// Caps service (CAP-18): create / get / patch / tombstone / history / list behind the thin caps-* handlers.
// Spec: openapi.yaml /caps, /caps/{capId}, /caps/{capId}/history; ADR-006 (every write appends HIST# in the same
// transaction, delete = tombstone); data-model.md (GSI2 maintained by the repository, tombstones drop GSI attributes).
import {
  Cap,
  type CapHistory,
  type CapInput,
  CapInput as CapInputSchema,
  type CapPatch,
  CapPatch as CapPatchSchema,
  CapStatus as CapStatusSchema,
  CapType,
  CountryCode,
  type Location,
  type Source,
  Ulid,
  normaliseBrand,
  parseCatalogQuery,
  parseLocationCode,
} from '@capcollector/shared';
import { z } from 'zod';

import { BadRequest, NotFound } from './errors.js';
import { ValidationError } from './http.js';
import { newId } from './ids.js';
import type { Repositories } from './repo/types.js';
import { assertFree, resolveLocation } from './pockets.js';
import { after, now } from './time.js';

/** Collections up to this size report `total` (CapPage.total); larger ones omit it (CAP-18). */
export const TOTAL_LIMIT = 5000;
export const LIST_DEFAULT_LIMIT = 60;
export const LIST_MAX_LIMIT = 200;

/** Re-checks the assembled record against the `Cap` contract (refines like forTrade ≤ quantity) and answers 422. */
function checkCap(candidate: unknown): Cap {
  const r = Cap.safeParse(candidate);
  if (!r.success) throw new ValidationError(r.error, 'body');
  return r.data;
}

/** The album id a record's album-kind location needs for its storage keys (data-model.md § Indexes). */
export async function albumIdOf(repos: Repositories, uid: string, cap: Cap): Promise<string | undefined> {
  if (cap.deletedAt !== undefined || cap.location?.kind !== 'album') return undefined;
  // Server-filled since CAP-50; records placed before it carry only the letter.
  if (cap.location.albumId) return cap.location.albumId;
  const album = await repos.albums.byLetter(uid, cap.location.album);
  if (!album) throw new Error(`cap ${cap.capId} points to album ${cap.location.album}, which does not exist`);
  return album.albumId;
}

/** A live cap of this user, or 404 (unknown and tombstoned look the same, openapi.yaml GET /caps/{capId}). */
export async function liveCap(repos: Repositories, uid: string, capId: string): Promise<Cap> {
  const cap = await repos.caps.get(uid, capId);
  if (!cap || cap.deletedAt !== undefined) throw new NotFound(`cap ${capId} not found`);
  return cap;
}

/** `{capId}` path parameter (openapi.yaml components.parameters.capId: a ULID). */
export const CapIdPath = z.object({ capId: Ulid });

/**
 * POST /caps body: the shared `CapInput`. Since CAP-50 `location` is accepted (a scan started from an empty pocket
 * lands in it); PATCH keeps rejecting it through the shared `CapPatch` (`location: z.never()`) — moves use the
 * location endpoints.
 */
export const CapCreateBody = CapInputSchema;
/** PATCH /caps/{capId} body: the shared `CapPatch` (v0.2). */
export const CapPatchBody = CapPatchSchema;

export async function createCap(repos: Repositories, uid: string, input: CapInput): Promise<Cap> {
  const ts = now();
  const { source, location: requested, ...fields } = input;
  const capId = newId();
  // CAP-50: the location is resolved (letter → albumId, geometry) and the pocket checked before the write; the
  // `LOCK#` marker goes in the same transaction as the cap (repo planCreate), so a race still ends in 409.
  const target = requested ? await resolveLocation(repos, uid, requested) : undefined;
  // ADR-016 §2 (CAP-148): the catalogue number is taken before the pocket check and the cap's transaction, so every
  // create path gets one and a create that fails from here on (pocket 409, race) leaves a gap; it is never retried.
  const catalogNo = await repos.caps.nextCatalogNo(uid);
  if (target) await assertFree(repos, uid, target, capId);
  const cap = checkCap({
    ...fields,
    ...(target ? { location: target.location } : {}),
    capId,
    catalogNo,
    status: input.status ?? 'complete',
    source,
    createdAt: ts,
    updatedAt: ts,
  });
  const history: CapHistory = { capId: cap.capId, ts, source, action: 'created', changes: [] };
  await repos.caps.put(uid, { cap, ...(target?.lockAlbumId ? { albumId: target.lockAlbumId } : {}), history });
  return cap;
}

export async function getCap(repos: Repositories, uid: string, capId: string): Promise<Cap> {
  return liveCap(repos, uid, capId);
}

/** Fields a PATCH may never touch (server-owned; `catalogNo` since v0.10, ADR-016 §1 — CapPatch already answers 422). */
const SERVER_FIELDS = new Set(['capId', 'createdAt', 'updatedAt', 'deletedAt', 'source', 'catalogNo']);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Applies the shared `CapPatch` semantics (v0.2): an absent key leaves the field untouched (the schema fills no
 * defaults), `null` clears an optional field. A cleared field is logged with `from` and no `to`.
 */
export async function patchCap(repos: Repositories, uid: string, capId: string, patch: CapPatch): Promise<Cap> {
  const prev = await liveCap(repos, uid, capId);
  const next: Record<string, unknown> = { ...prev };
  const changes: CapHistory['changes'] = [];
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined || SERVER_FIELDS.has(field)) continue;
    const from = prev[field as keyof Cap];
    if (value === null) {
      if (from === undefined) continue;
      changes.push({ field, from });
      delete next[field];
      continue;
    }
    if (same(from, value)) continue;
    changes.push({ field, ...(from === undefined ? {} : { from }), to: value });
    next[field] = value;
  }
  if (changes.length === 0) return prev;

  const ts = after(prev.updatedAt);
  next.updatedAt = ts;
  const cap = checkCap(next);
  // The history entry carries who made the change; the record keeps its original provenance.
  const source: Source = patch.source ?? 'manual';
  const history: CapHistory = { capId, ts, source, action: 'updated', changes };
  const albumId = await albumIdOf(repos, uid, prev);
  await repos.caps.patch(
    uid,
    { cap: prev, ...(albumId ? { albumId } : {}) },
    { cap, ...(albumId ? { albumId } : {}), history },
  );
  return cap;
}

/** Tombstone (ADR-006). Idempotent: an already-deleted cap answers 204 again without a new history entry. */
export async function deleteCap(repos: Repositories, uid: string, capId: string): Promise<void> {
  const prev = await repos.caps.get(uid, capId);
  if (!prev) throw new NotFound(`cap ${capId} not found`);
  if (prev.deletedAt !== undefined) return;
  const ts = after(prev.updatedAt);
  const albumId = await albumIdOf(repos, uid, prev);
  const history: CapHistory = {
    capId,
    ts,
    source: 'manual',
    action: 'deleted',
    changes: [{ field: 'deletedAt', to: ts }],
  };
  await repos.caps.softDelete(uid, { cap: prev, ...(albumId ? { albumId } : {}) }, history);
}

/** Newest first (openapi.yaml). Ownership is checked through the user's cap item; tombstoned caps keep their history. */
export async function capHistory(repos: Repositories, uid: string, capId: string): Promise<CapHistory[]> {
  const cap = await repos.caps.get(uid, capId);
  if (!cap) throw new NotFound(`cap ${capId} not found`);
  return (await repos.caps.history(capId)).reverse();
}

// ---------------------------------------------------------------------------------------------------------------
// List (GET /caps)

const Bool = z.enum(['true', 'false']).transform((v) => v === 'true');
export const ListSort = z.enum(['brand', 'newest', 'country', 'year', 'catalog']);
export type ListSort = z.infer<typeof ListSort>;

/** Query of GET /caps (openapi.yaml parameters). */
export const CapListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: CapStatusSchema.optional(),
  country: CountryCode.optional(),
  type: CapType.optional(),
  /** v0.3 (CAP-76/78): exact brand, normalised like GSI2 (`normaliseBrand`: case- and accent-insensitive). */
  brand: z.string().trim().min(1).max(80).optional(),
  tag: z.string().trim().min(1).max(30).optional(),
  forTrade: Bool.optional(),
  sort: ListSort.default('brand'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT),
  includeDeleted: Bool.default(false),
});
export type CapListQuery = z.infer<typeof CapListQuery>;

export interface CapPage {
  items: Cap[];
  cursor?: string;
  total?: number;
}

/** True when the free text or location code `q` matches the cap. Accent- and case-insensitive (normaliseBrand). */
export function matchesQuery(cap: Cap, q: string): boolean {
  const code = parseLocationCode(q);
  if (code && cap.location && sameLocation(cap.location, code)) return true;
  const needle = normaliseBrand(q);
  if (!needle) return false;
  const hay = [cap.brand, cap.variant, cap.producer, cap.textOnCap, ...cap.tags];
  return hay.some((h) => h !== undefined && normaliseBrand(h).includes(needle));
}

export function sameLocation(have: Location, want: Location): boolean {
  if (want.kind === 'album') {
    return (
      have.kind === 'album' && have.album === want.album && have.sheet === want.sheet && have.pocket === want.pocket
    );
  }
  // A bare letter `B` names a box/frame (physical-link.md § Location code).
  return have.kind !== 'album' && have.album === want.album;
}

function matchesFilters(cap: Cap, f: CapListQuery): boolean {
  if (f.status && cap.status !== f.status) return false;
  if (f.country && cap.country !== f.country) return false;
  if (f.type && cap.type !== f.type) return false;
  if (f.brand !== undefined && normaliseBrand(cap.brand) !== normaliseBrand(f.brand)) return false;
  if (f.tag && !cap.tags.some((t) => normaliseBrand(t) === normaliseBrand(f.tag!))) return false;
  if (f.forTrade !== undefined && cap.forTrade > 0 !== f.forTrade) return false;
  if (f.q && !matchesSearch(cap, f.q)) return false;
  return true;
}

/**
 * ADR-016 §3 (CAP-148): a `q` read as a catalogue number (`42`, `0042`, `#42`, `Nº 42`) matches only the cap with that
 * number and is not also searched as free text; any other `q` is the free-text / location-code search.
 */
function matchesSearch(cap: Cap, q: string): boolean {
  const n = parseCatalogQuery(q);
  return n === null ? matchesQuery(cap, q) : cap.catalogNo === n;
}

/** The fields a sort compares, kept in the cursor so a page resumes after the last item even if items changed. */
const SortKey = z.object({
  capId: z.string(),
  brand: z.string(),
  variant: z.string().optional(),
  country: z.string().optional(),
  year: z.number().optional(),
  catalogNo: z.number().optional(),
  createdAt: z.string(),
});
type SortKey = z.infer<typeof SortKey>;
const Cursor = z.object({ s: ListSort, k: SortKey });

const str = (a: string | undefined, b: string | undefined) => (a ?? '').localeCompare(b ?? '', 'en');
/** Missing values sort last in ascending order. */
function missingLast<T>(a: T | undefined, b: T | undefined, cmp: (x: T, y: T) => number): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return cmp(a, b);
}
const byBrand = (a: SortKey, b: SortKey) =>
  str(normaliseBrand(a.brand), normaliseBrand(b.brand)) || str(a.variant, b.variant);
const byId = (a: SortKey, b: SortKey) => (a.capId < b.capId ? -1 : a.capId > b.capId ? 1 : 0);

/**
 * Total orders (capId breaks ties): brand A→Z then variant; newest = createdAt descending; country A→Z (none last)
 * then brand; year oldest first (none last) then brand; catalog = catalogNo ascending, caps without one last
 * (v0.10, ADR-016 §3).
 */
export const COMPARATORS: Record<ListSort, (a: SortKey, b: SortKey) => number> = {
  brand: (a, b) => byBrand(a, b) || byId(a, b),
  newest: (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || byId(b, a),
  country: (a, b) => missingLast(a.country, b.country, str) || byBrand(a, b) || byId(a, b),
  year: (a, b) => missingLast(a.year, b.year, (x, y) => x - y) || byBrand(a, b) || byId(a, b),
  catalog: (a, b) => missingLast(a.catalogNo, b.catalogNo, (x, y) => x - y) || byId(a, b),
};

const sortKey = (c: Cap): SortKey => ({
  capId: c.capId,
  brand: c.brand,
  createdAt: c.createdAt,
  ...(c.variant === undefined ? {} : { variant: c.variant }),
  ...(c.country === undefined ? {} : { country: c.country }),
  ...(c.year === undefined ? {} : { year: c.year }),
  ...(c.catalogNo === undefined ? {} : { catalogNo: c.catalogNo }),
});

export function encodeListCursor(sort: ListSort, last: Cap): string {
  return Buffer.from(JSON.stringify({ s: sort, k: sortKey(last) }), 'utf8').toString('base64url');
}

function decodeListCursor(cursor: string, sort: ListSort): SortKey {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequest('Invalid cursor');
  }
  const r = Cursor.safeParse(raw);
  if (!r.success) throw new BadRequest('Invalid cursor');
  if (r.data.s !== sort) throw new BadRequest('The cursor belongs to another sort order');
  return r.data.k;
}

/**
 * GET /caps. SPEC-GAP CAP-78: the story suggests querying GSI2 for `brand`, but GSI2's partition `BRAND#<normalised>`
 * is not scoped to the user, its projection lacks the fields the other filters need (country, type, tags, …), and
 * tombstones leave it (so `includeDeleted` could not be served from it). The list already reads the user's caps in
 * one pass (CAP-18), so `brand` is applied there with the same `normaliseBrand` as GSI2: identical matches, no extra
 * reads, no other user's rows.
 */
export async function listCaps(repos: Repositories, uid: string, query: CapListQuery): Promise<CapPage> {
  const all = await repos.caps.listAll(uid, { includeDeleted: query.includeDeleted });
  const cmp = COMPARATORS[query.sort];
  const matching = all.filter((c) => matchesFilters(c, query)).sort((a, b) => cmp(sortKey(a), sortKey(b)));
  let start = 0;
  if (query.cursor) {
    const last = decodeListCursor(query.cursor, query.sort);
    const i = matching.findIndex((c) => cmp(sortKey(c), last) > 0);
    start = i === -1 ? matching.length : i;
  }
  const items = matching.slice(start, start + query.limit);
  const more = start + items.length < matching.length;
  return {
    items,
    ...(more ? { cursor: encodeListCursor(query.sort, items.at(-1)!) } : {}),
    ...(all.length <= TOTAL_LIMIT ? { total: matching.length } : {}),
  };
}
