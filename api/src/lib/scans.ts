// Scans service (CAP-37): POST /scans/analyse and GET /scans behind thin handlers. Spec: ADR-004 (hash first, AI
// second, brand re-check), ADR-003 (every capture ends in one of three outcomes), openapi.yaml /scans/analyse
// ("nothing is saved" except the Scan item), data-model.md § Scan and § dHash comparison (in-memory Hamming over the
// user's live caps). Invariant (CLAUDE.md): the vision adapter is called ONLY when no stored hash is a near-match.
// CAP-63: with `useAi: false` the brand re-check (step 3) still runs on `known.brand`/`known.variant`, so an answer
// pasted from an external AI (ADR-007, CAP-45) gets the same server-side duplicate check.
// CAP-132 (ADR-014): every non-duplicate answer carries up to 3 `similar` caps ("do you already have it?"), from the
// same brand with any variant and from dHash distances just over the threshold. No extra AI call; the Scan is unchanged.
import {
  type AnalyseRequest,
  AnalyseResponse,
  type Cap,
  type CapFields,
  Scan,
  type ScanOutcome,
  type SimilarCap,
  isUnknownBrand,
  normaliseBrand,
} from '@capcollector/shared';
import { z } from 'zod';

import { ServiceUnavailable } from './errors.js';
import { ValidationError } from './http.js';
import { ownsKey } from './images.js';
import type { Page, Repositories } from './repo/types.js';
import { now } from './time.js';
import type { IdentifyResult, VisionAdapter } from './vision/adapter.js';

export const SCANS_DEFAULT_LIMIT = 50;
export const SCANS_MAX_LIMIT = 200;

/** Query of GET /scans (openapi.yaml: limit default 50, max 200; opaque cursor). */
export const ScanListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(SCANS_MAX_LIMIT).default(SCANS_DEFAULT_LIMIT),
  cursor: z.string().optional(),
});
export type ScanListQuery = z.infer<typeof ScanListQuery>;

/** Bits that differ between two 64-bit dHashes given as 16 hex chars (shared `DHash`). */
export function hammingDistance(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let bits = 0;
  while (x > 0n) {
    bits += Number(x & 1n);
    x >>= 1n;
  }
  return bits;
}

interface Nearest {
  capId: string;
  distance: number;
}

/**
 * Closest live cap by image (ADR-004 step 1): the top hash against every stored top hash, and the underside against
 * stored undersides when both sides have one; a cap's distance is the smaller of the two. Ties keep the first found.
 */
export function nearestByHash(
  hashes: readonly { capId: string; dhash?: string; dhashUnderside?: string }[],
  dhash: string,
  dhashUnderside: string | undefined,
): Nearest | undefined {
  let best: Nearest | undefined;
  for (const h of hashes) {
    const ds = [
      ...(h.dhash ? [hammingDistance(dhash, h.dhash)] : []),
      ...(dhashUnderside && h.dhashUnderside ? [hammingDistance(dhashUnderside, h.dhashUnderside)] : []),
    ];
    if (ds.length === 0) continue;
    const distance = Math.min(...ds);
    if (!best || distance < best.distance) best = { capId: h.capId, distance };
  }
  return best;
}

/** ADR-014 §1: at most this many `similar` candidates in an answer. */
export const SIMILAR_MAX = 3;
/** At most this many candidates' full caps are read to score them (per-cap gets; never a table scan). */
export const SIMILAR_MAX_FETCH = 25;

/** The identifying fields besides the brand that score a `similar` candidate (ADR-014 §1). */
const SCORED_FIELDS = ['variant', 'producer', 'country', 'type', 'year', 'textOnCap'] as const;

/** Normalised as GSI2 does; empty never matches. */
const norm = (v: unknown) => (v === undefined || v === null ? '' : normaliseBrand(String(v)));

/** How many of the scored fields of `cap` equal the AI's answer (ADR-014 §1). */
export function matchingFields(cap: Partial<CapFields>, fields: Partial<CapFields>): number {
  return SCORED_FIELDS.filter((f) => {
    const a = norm(fields[f]);
    return a !== '' && a === norm(cap[f]);
  }).length;
}

interface Candidate extends SimilarCap {
  both: boolean;
}

/** ADR-014 §1 order: found by both rules, then score desc, then distance asc, then capId (stable). */
export function rankSimilar(candidates: readonly Candidate[]): SimilarCap[] {
  return [...candidates]
    .sort(
      (a, b) =>
        Number(b.both) - Number(a.both) ||
        b.matchingFields - a.matchingFields ||
        a.hammingDistance - b.hammingDistance ||
        a.capId.localeCompare(b.capId),
    )
    .slice(0, SIMILAR_MAX)
    .map(({ capId, by, hammingDistance, matchingFields }) => ({ capId, by, hammingDistance, matchingFields }));
}

export interface AnalyseDeps {
  repos: Repositories;
  vision: VisionAdapter;
  /** `CAP_DHASH_THRESHOLD` (config): max distance that still counts as a duplicate. */
  threshold: number;
}

/** The image keys must be this user's uploads (`<uid>/<ulid>/<side>.webp`, CAP-20): the adapter reads them from S3. */
function assertOwnImageKeys(uid: string, keys: AnalyseRequest['imageKeys']): void {
  const issues = (['top', 'underside'] as const).flatMap((side) => {
    const key = keys[side];
    return key !== undefined && !ownsKey(uid, key)
      ? [{ code: 'custom' as const, path: ['imageKeys', side], message: 'not an image key of this user', input: key }]
      : [];
  });
  if (issues.length > 0) throw new ValidationError(new z.ZodError(issues), 'body');
}

/** Same normalisation as GSI2 (shared keys.ts) so "Clásica" and "clasica" are one variant; absent = no variant. */
const sameVariant = (a: string | undefined, b: string | undefined) =>
  normaliseBrand(a ?? '') === normaliseBrand(b ?? '');

/**
 * POST /scans/analyse. Writes exactly one item — the `Scan` (`SCAN#<ts>#<scanId>`) — whatever the outcome, including
 * when the model is unavailable (stored with `aiCalled: true`, no `aiModel`, `unidentified`), then answers 503.
 */
export async function analyse(deps: AnalyseDeps, uid: string, req: AnalyseRequest): Promise<AnalyseResponse> {
  assertOwnImageKeys(uid, req.imageKeys);
  const { repos, vision, threshold } = deps;
  // Re-identify (`capId` present) must not find the cap being re-identified.
  const hashes = (await repos.caps.hashes(uid)).filter((h) => h.capId !== req.capId);
  const nearest = nearestByHash(hashes, req.dhash, req.dhashUnderside);

  const base = {
    scanId: req.scanId,
    ts: now(),
    dhash: req.dhash,
    ...(req.dhashUnderside ? { dhashUnderside: req.dhashUnderside } : {}),
    ...(nearest ? { bestDistance: nearest.distance } : {}),
    threshold,
  };
  const store = (scan: Omit<Scan, keyof typeof base>) => repos.scans.put(uid, Scan.parse({ ...base, ...scan }));
  const answer = (r: Omit<AnalyseResponse, 'scanId' | 'suggestions'> & { suggestions?: string[] }) =>
    AnalyseResponse.parse({ scanId: req.scanId, ...r });

  // Step 1 — near-match by image: duplicate, the AI is never called.
  if (nearest && nearest.distance <= threshold) {
    const match = { capId: nearest.capId, hammingDistance: nearest.distance, by: 'dhash' as const };
    await store({ outcome: 'duplicate', match, aiCalled: false });
    return answer({ outcome: 'duplicate', match });
  }

  // Step 3 over GSI2 for a given brand + variant, limited to this user's live caps (minus the re-identified cap).
  const mine = new Map(hashes.map((h) => [h.capId, h]));
  const brandMatch = async (brand: string, variant: string | undefined) => {
    // CAP-134 (ADR-014 §7): an unreadable brand ("Unknown", "Desconocida", "?", "") never matches another by name,
    // whether it came from `known` or from the adapter; such caps still match by picture in step 1.
    if (isUnknownBrand(brand)) return undefined;
    const hit = (await repos.caps.listGsi2(brand, variant)).find(
      (e) => mine.has(e.capId) && sameVariant(e.variant, variant),
    );
    if (!hit) return undefined;
    // SPEC-GAP CAP-37: `DuplicateMatch.hammingDistance` is required even for `by: brand`; we report the image distance
    // to the matched cap, or 64 (maximally different) when that cap has no stored hash.
    const stored = mine.get(hit.capId);
    const d = nearestByHash(stored ? [stored] : [], req.dhash, req.dhashUnderside)?.distance ?? 64;
    return { capId: hit.capId, hammingDistance: d, by: 'brand' as const };
  };

  // ADR-014: "do you already have it?" — `dhash` candidates (threshold < d ≤ 2 × threshold) for any non-duplicate
  // outcome, plus `brand` candidates (same normalised brand, any variant, never an unknown brand — §7) once the AI has
  // named a brand. Scored by the AI's other fields; only the candidates' caps are read.
  const distanceTo = (capId: string) => {
    const stored = mine.get(capId);
    return nearestByHash(stored ? [stored] : [], req.dhash, req.dhashUnderside)?.distance ?? 64;
  };
  const similarOf = async (fields?: Partial<CapFields> & { brand: string }) => {
    const byHash = new Map<string, number>();
    for (const h of hashes) {
      const d = distanceTo(h.capId);
      if (d > threshold && d <= 2 * threshold) byHash.set(h.capId, d);
    }
    const byBrand = new Set<string>();
    if (fields && !isUnknownBrand(fields.brand)) {
      for (const e of await repos.caps.listGsi2(fields.brand)) if (mine.has(e.capId)) byBrand.add(e.capId);
    }
    const ids = [...new Set([...byBrand, ...byHash.keys()])];
    if (ids.length === 0) return {};
    const pre = ids
      .map((capId) => ({
        capId,
        both: byBrand.has(capId) && byHash.has(capId),
        d: byHash.get(capId) ?? distanceTo(capId),
      }))
      .sort((a, b) => Number(b.both) - Number(a.both) || a.d - b.d || a.capId.localeCompare(b.capId))
      // SPEC-GAP CAP-132: ADR-014 scores every candidate; past SIMILAR_MAX_FETCH (a brand with dozens of variants) only
      // the closest by image are read and scored, so a lookup never grows with the collection.
      .slice(0, SIMILAR_MAX_FETCH);
    const caps = fields
      ? await Promise.all(pre.map((c) => repos.caps.get(uid, c.capId)))
      : pre.map(() => undefined as Cap | undefined);
    const candidates: Candidate[] = pre.map((c, i) => ({
      capId: c.capId,
      by: byBrand.has(c.capId) ? 'brand' : 'dhash',
      hammingDistance: c.d,
      matchingFields: fields && caps[i] ? matchingFields(caps[i], fields) : 0,
      both: c.both,
    }));
    const similar = rankSimilar(candidates);
    console.info(
      JSON.stringify({ msg: 'analyse: similar caps', scanId: req.scanId, similar: similar.map((x) => x.capId) }),
    );
    return { similar };
  };

  const known = req.known;
  // "AI off": duplicate checks only (dHash above, then brand + variant from `known` when given — CAP-63), then
  // manual / exchange. The adapter is never called on this path.
  if (!req.useAi) {
    const match = known?.brand ? await brandMatch(known.brand, known.variant) : undefined;
    if (match) {
      await store({ outcome: 'duplicate', match, aiCalled: false });
      return answer({ outcome: 'duplicate', match });
    }
    await store({ outcome: 'unidentified', aiCalled: false });
    return answer({ outcome: 'unidentified', suggestions: [], ...(await similarOf()) });
  }

  // Step 2 — the vision model.
  const result: IdentifyResult = await vision.identify({
    imageKeys: req.imageKeys,
    ...(known ? { known } : {}),
    ...(req.language ? { language: req.language } : {}),
  });
  if (result.status === 'unavailable') {
    await store({ outcome: 'unidentified', aiCalled: true });
    throw new ServiceUnavailable('AI identification is unavailable; continue with manual entry or exchange');
  }
  const ai = {
    aiCalled: true,
    aiModel: result.aiModel,
    ...(result.aiConfidence === undefined ? {} : { aiConfidence: result.aiConfidence }),
    ...(result.usage ?? {}),
  };
  if (result.status === 'unidentified') {
    await store({ outcome: 'unidentified', ...ai });
    return answer({
      outcome: 'unidentified',
      aiModel: result.aiModel,
      suggestions: result.suggestions.slice(0, 5),
      ...(await similarOf()),
    });
  }

  // Step 3 — normalised brand + variant re-check on the adapter's answer. `known` is only a prior: when the adapter
  // names another brand, the adapter's wins (CAP-63) and we note it — scan id only, no field values in the logs.
  const { brand, variant } = result.fields;
  if (known?.brand && normaliseBrand(known.brand) !== normaliseBrand(brand)) {
    console.info(
      JSON.stringify({ msg: 'analyse: adapter brand differs from known; using the adapter', scanId: req.scanId }),
    );
  }
  const match = await brandMatch(brand, variant);
  const outcome: ScanOutcome = match ? 'duplicate' : 'identified';
  if (match) {
    await store({ outcome, match, ...ai });
    return answer({ outcome, match, fields: result.fields, aiModel: result.aiModel, ...confidenceOf(result) });
  }
  await store({ outcome, ...ai });
  return answer({
    outcome,
    fields: result.fields,
    aiModel: result.aiModel,
    ...confidenceOf(result),
    ...(await similarOf(result.fields)),
  });
}

const confidenceOf = (r: { confidence?: Record<string, number> }) => (r.confidence ? { confidence: r.confidence } : {});

/** GET /scans: newest first, cursor-paged (openapi.yaml /scans). */
export async function listScans(repos: Repositories, uid: string, q: ScanListQuery): Promise<Page<Scan>> {
  return repos.scans.list(uid, { limit: q.limit, ...(q.cursor ? { cursor: q.cursor } : {}) });
}
