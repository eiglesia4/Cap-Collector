// Scans API (CAP-37) over the in-memory repositories: ADR-004 step 1 (dHash near-match → duplicate, AI never called),
// step 2 (vision adapter; the CAP-37 stub → 503 with the Scan still stored), step 3 (brand + variant re-check),
// useAi=false, re-identify, GET /scans paging. Spec: openapi.yaml /scans/analyse, /scans; data-model.md § Scan.
import { AnalyseResponse, type Cap, Problem, Scan } from '@capcollector/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handler as analyseH } from '../src/handlers/scans-analyse.js';
import { handler as listH } from '../src/handlers/scans-list.js';
import { newId } from '../src/lib/ids.js';
import { setRepositories } from '../src/lib/repo/index.js';
import { createMemoryRepositories } from '../src/lib/repo/memory.js';
import type { Repositories } from '../src/lib/repo/types.js';
import { hammingDistance, nearestByHash } from '../src/lib/scans.js';
import {
  type IdentifyResult,
  StubVisionAdapter,
  type VisionAdapter,
  getVisionAdapter,
  setVisionAdapter,
} from '../src/lib/vision/adapter.js';
import { useAwsTestEnv } from './support/aws-env.js';
import { apiEvent, makeCap, makeHistory } from './support/fixtures.js';

const UID = 'apple-sub-1';
const TOP = 'a3f0c81e7b2d9f44';
/** `TOP` with the lowest `n` bits flipped: Hamming distance exactly `n`. */
const flip = (hash: string, n: number) =>
  (BigInt(`0x${hash}`) ^ ((1n << BigInt(n)) - 1n)).toString(16).padStart(16, '0');

let repos: Repositories;
useAwsTestEnv();
beforeEach(() => {
  repos = createMemoryRepositories();
  setRepositories(repos);
});
afterEach(() => {
  setRepositories(undefined);
  setVisionAdapter(undefined);
});

/** A spy adapter answering `result`; the tests assert whether it was called. */
function fakeVision(result: IdentifyResult = { status: 'unavailable', reason: 'test' }) {
  const identify = vi.fn<VisionAdapter['identify']>(async () => result);
  setVisionAdapter({ identify });
  return identify;
}

async function storeCap(over: Partial<Cap> = {}): Promise<Cap> {
  const cap = makeCap({ location: undefined, ...over });
  await repos.caps.put(UID, { cap, history: makeHistory(cap.capId, 'created', cap.createdAt) });
  return cap;
}

const keys = (uid = UID) => ({ top: `${uid}/${newId()}/top.webp` });
const body = (over: Record<string, unknown> = {}) => ({ scanId: newId(), dhash: TOP, imageKeys: keys(), ...over });
const json = <T>(res: { body?: string | undefined }) => JSON.parse(res.body ?? 'null') as T;
const call = (b: Record<string, unknown>, uid = UID) => analyseH(apiEvent({ uid, body: JSON.stringify(b) }));
const scans = async () => (await repos.scans.list(UID, { limit: 200 })).items;

describe('scans: POST /scans/analyse', () => {
  it('[T-api-042] dHash within the threshold → duplicate by dhash and the vision adapter is NOT called; distance 11 is not a duplicate', async () => {
    expect(hammingDistance(TOP, TOP)).toBe(0);
    expect(hammingDistance(TOP, flip(TOP, 10))).toBe(10);
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);

    const near = await storeCap({ dhash: flip(TOP, 10) });
    await storeCap({ dhash: flip(TOP, 30) });
    await storeCap({ dhash: undefined, dhashUnderside: undefined });
    const identify = fakeVision();

    const res = await call(body());
    expect(res.statusCode).toBe(200);
    const out = AnalyseResponse.parse(json(res));
    expect(out).toMatchObject({ outcome: 'duplicate', match: { capId: near.capId, hammingDistance: 10, by: 'dhash' } });
    expect(identify).not.toHaveBeenCalled();
    expect(await scans()).toEqual([
      expect.objectContaining({ outcome: 'duplicate', bestDistance: 10, threshold: 10, aiCalled: false }),
    ]);

    // Underside near-match counts too (both sides hashed), and the closer side wins.
    expect(nearestByHash([{ capId: 'x', dhash: flip(TOP, 40), dhashUnderside: TOP }], TOP, TOP)).toEqual({
      capId: 'x',
      distance: 0,
    });
    expect(nearestByHash([{ capId: 'x', dhashUnderside: TOP }], TOP, undefined)).toBeUndefined();

    // Tombstoned caps are not candidates, and distance threshold + 1 is not a duplicate.
    setRepositories((repos = createMemoryRepositories()));
    const gone = await storeCap({ dhash: TOP });
    await repos.caps.softDelete(UID, { cap: gone }, makeHistory(gone.capId, 'deleted'));
    await storeCap({ dhash: flip(TOP, 11) });
    const far = await call(body({ useAi: false }));
    expect(json<{ outcome: string }>(far).outcome).toBe('unidentified');
    expect(identify).not.toHaveBeenCalled();
  });

  it('[T-api-043] no near-match + CAP_VISION=off (stub adapter) → 503 Problem; the Scan is stored with aiCalled, no aiModel, unidentified; nothing else written', async () => {
    process.env.CAP_VISION = 'off';
    expect(getVisionAdapter()).toBeInstanceOf(StubVisionAdapter);
    await storeCap({ dhash: flip(TOP, 40) });
    const before = await repos.caps.listAll(UID, { includeDeleted: true });

    const b = body();
    const res = await call(b);
    expect(res.statusCode).toBe(503);
    expect(res.headers?.['content-type']).toBe('application/problem+json');
    expect(Problem.parse(json(res))).toMatchObject({ status: 503, title: 'Service unavailable' });

    const [scan] = await scans();
    expect(Scan.parse(scan)).toMatchObject({
      scanId: b.scanId,
      outcome: 'unidentified',
      aiCalled: true,
      bestDistance: 40,
      threshold: 10,
      dhash: TOP,
    });
    expect(scan).not.toHaveProperty('aiModel');
    expect(scan).not.toHaveProperty('match');
    expect(await repos.caps.listAll(UID, { includeDeleted: true })).toEqual(before);
  });

  it('[T-api-044] useAi=false → unidentified with empty suggestions, adapter not called; foreign image keys → 422 with nothing stored', async () => {
    const identify = fakeVision();
    const res = await call(body({ useAi: false, dhashUnderside: flip(TOP, 3) }));
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ outcome: 'unidentified', suggestions: [] });
    expect(identify).not.toHaveBeenCalled();
    const [scan] = await scans();
    expect(scan).toMatchObject({ outcome: 'unidentified', aiCalled: false, dhashUnderside: flip(TOP, 3) });
    expect(scan).not.toHaveProperty('bestDistance');

    const bad = await call(body({ imageKeys: { top: keys('mallory').top, underside: 'x/y.webp' } }));
    expect(bad.statusCode).toBe(422);
    expect(json<Problem>(bad).errors?.map((e) => e.path)).toEqual(['body.imageKeys.top', 'body.imageKeys.underside']);
    expect((await call({ ...body(), dhash: 'XYZ' })).statusCode).toBe(422);
    expect(await scans()).toHaveLength(1);
    expect(identify).not.toHaveBeenCalled();
  });

  it('[T-api-045] re-identify skips its own capId: a cap with the same hash is not its own duplicate', async () => {
    const self = await storeCap({ dhash: TOP });
    const identify = fakeVision({ status: 'unidentified', aiModel: 'fake-model', suggestions: ['Mahou'] });

    const res = await call(body({ capId: self.capId, known: { brand: 'Mahou' } }));
    expect(json(res)).toMatchObject({ outcome: 'unidentified', aiModel: 'fake-model', suggestions: ['Mahou'] });
    expect(identify).toHaveBeenCalledWith(expect.objectContaining({ known: { brand: 'Mahou' } }));
    // The same request without capId finds it.
    expect(json(await call(body()))).toMatchObject({ outcome: 'duplicate', match: { capId: self.capId } });
    expect(identify).toHaveBeenCalledTimes(1);
  });

  it('[T-api-095] language (contracts v0.4) reaches the adapter on a new scan and on re-identify; absent → not sent; an unknown language → 422 before the adapter', async () => {
    const self = await storeCap({ dhash: flip(TOP, 40) });
    const identify = fakeVision({ status: 'unidentified', aiModel: 'fake-model', suggestions: [] });

    expect((await call(body({ language: 'es' }))).statusCode).toBe(200);
    expect(identify).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'es' }));

    await call(body({ capId: self.capId, known: { brand: 'Mahou' }, language: 'es' }));
    expect(identify).toHaveBeenLastCalledWith(expect.objectContaining({ known: { brand: 'Mahou' }, language: 'es' }));

    await call(body());
    expect(identify.mock.lastCall![0]).not.toHaveProperty('language');
    expect(identify).toHaveBeenCalledTimes(3);

    // SPEC-GAP CAP-96: the story says 400; the API answers every zod failure with 422 (openapi.yaml, lib/http.ts).
    const bad = await call(body({ language: 'fr' }));
    expect(bad.statusCode).toBe(422);
    expect(identify).toHaveBeenCalledTimes(3);
  });

  it('[T-api-046] brand re-check: an identified brand+variant already in the collection → duplicate by brand; a new one → identified with tokens and cost stored', async () => {
    const mahou = await storeCap({ brand: 'Mahou', variant: 'Clásica', dhash: flip(TOP, 20) });
    await storeCap({ brand: 'Mahou', variant: 'Sin', dhash: undefined });
    const usage = { inputTokens: 1200, outputTokens: 80, costEstimateUsd: 0.0004 };
    const identify = fakeVision({
      status: 'identified',
      aiModel: 'fake-model',
      fields: { brand: 'MAHOU', variant: 'clasica', country: 'ES' },
      confidence: { brand: 0.9 },
      aiConfidence: 0.9,
      usage,
    });
    const dup = json<AnalyseResponse>(await call(body()));
    expect(dup).toMatchObject({
      outcome: 'duplicate',
      match: { capId: mahou.capId, hammingDistance: 20, by: 'brand' },
      fields: { brand: 'MAHOU', variant: 'clasica' },
      aiModel: 'fake-model',
      confidence: { brand: 0.9 },
    });
    expect(identify).toHaveBeenCalledTimes(1);

    // Same brand, a variant not in the collection (and no variant at all) → identified.
    identify.mockResolvedValue({ status: 'identified', aiModel: 'fake-model', fields: { brand: 'Mahou' }, usage });
    const fresh = json<AnalyseResponse>(await call(body()));
    expect(fresh).toMatchObject({ outcome: 'identified', fields: { brand: 'Mahou' } });
    expect(fresh).not.toHaveProperty('match');

    // A brand match on a cap without a stored hash reports the maximal distance.
    identify.mockResolvedValue({
      status: 'identified',
      aiModel: 'fake-model',
      fields: { brand: 'Mahou', variant: 'Sin' },
    });
    expect(json<AnalyseResponse>(await call(body())).match).toMatchObject({ hammingDistance: 64, by: 'brand' });

    const stored = await scans();
    expect(stored.map((s) => s.outcome)).toEqual(['duplicate', 'identified', 'duplicate']);
    // Newest first: [3rd brand dup, 2nd identified, 1st brand dup].
    expect(stored[2]).toMatchObject({
      aiCalled: true,
      aiModel: 'fake-model',
      aiConfidence: 0.9,
      ...usage,
      match: { by: 'brand' },
    });
    expect(stored[1]).toMatchObject({ aiCalled: true, aiModel: 'fake-model', ...usage });
    expect(stored[0]).toMatchObject({ aiCalled: true, match: { capId: expect.any(String), by: 'brand' } });
    expect(stored[0]).not.toHaveProperty('inputTokens');
  });
});

describe('scans: brand re-check from `known` (CAP-63)', () => {
  it('[T-api-081] useAi=false + known brand/variant of an existing cap → duplicate by brand (normalised), adapter not called, Scan stored with aiCalled false', async () => {
    const mahou = await storeCap({ brand: 'Mahou', variant: 'Clásica', dhash: flip(TOP, 20) });
    const identify = fakeVision();

    const res = await call(body({ useAi: false, known: { brand: 'MAHOU', variant: 'clasica', country: 'ES' } }));
    expect(res.statusCode).toBe(200);
    const out = json<AnalyseResponse>(res);
    expect(out).toMatchObject({
      outcome: 'duplicate',
      match: { capId: mahou.capId, hammingDistance: 20, by: 'brand' },
    });
    expect(out).not.toHaveProperty('fields');
    expect(identify).not.toHaveBeenCalled();
    const [scan] = await scans();
    expect(scan).toMatchObject({ outcome: 'duplicate', aiCalled: false, match: { capId: mahou.capId, by: 'brand' } });
    expect(scan).not.toHaveProperty('aiModel');
  });

  it('[T-api-082] useAi=false with no brand match (other variant, other brand, tombstoned cap, no brand) → unidentified with empty suggestions', async () => {
    await storeCap({ brand: 'Mahou', variant: 'Clásica', dhash: flip(TOP, 21) });
    const gone = await storeCap({ brand: 'Alhambra', dhash: flip(TOP, 30) });
    await repos.caps.softDelete(UID, { cap: gone }, makeHistory(gone.capId, 'deleted'));
    const identify = fakeVision();

    for (const known of [
      { brand: 'Mahou', variant: 'Sin' },
      { brand: 'Mahou' },
      { brand: 'Estrella Galicia' },
      { brand: 'Alhambra' },
      { variant: 'Clásica' },
    ]) {
      expect(json(await call(body({ useAi: false, known })))).toEqual({
        scanId: expect.any(String),
        outcome: 'unidentified',
        suggestions: [],
      });
    }
    expect(identify).not.toHaveBeenCalled();
    expect((await scans()).every((s) => s.outcome === 'unidentified' && !s.aiCalled && !s.match)).toBe(true);
  });

  it('[T-api-083] re-identify with useAi=false excludes its own capId from the brand step; another cap of that brand still matches', async () => {
    const self = await storeCap({ brand: 'Mahou', variant: 'Clásica', dhash: flip(TOP, 20) });
    const known = { brand: 'Mahou', variant: 'Clásica' };
    const identify = fakeVision();

    expect(json(await call(body({ useAi: false, capId: self.capId, known })))).toMatchObject({
      outcome: 'unidentified',
      suggestions: [],
    });
    const twin = await storeCap({ brand: 'Mahou', variant: 'Clasica', dhash: undefined });
    expect(json(await call(body({ useAi: false, capId: self.capId, known })))).toMatchObject({
      outcome: 'duplicate',
      match: { capId: twin.capId, hammingDistance: 64, by: 'brand' },
    });
    expect(identify).not.toHaveBeenCalled();
  });

  it('[T-api-084] useAi=true: step 3 runs on the adapter brand, not on known; a different known brand is logged at info without field values', async () => {
    const mahou = await storeCap({ brand: 'Mahou', dhash: flip(TOP, 20) });
    await storeCap({ brand: 'Alhambra', dhash: flip(TOP, 30) });
    fakeVision({ status: 'identified', aiModel: 'fake-model', fields: { brand: 'Mahou', variant: 'Clásica' } });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      const out = json<AnalyseResponse>(await call(body({ known: { brand: 'Alhambra' } })));
      expect(out).toMatchObject({
        outcome: 'duplicate',
        match: { capId: mahou.capId, by: 'brand' },
        aiModel: 'fake-model',
      });
      expect(info).toHaveBeenCalledTimes(1);
      const line = String(info.mock.calls[0]?.[0]);
      expect(line).toContain(out.scanId);
      expect(line).not.toMatch(/Alhambra|Mahou/);

      // Same brand as known (normalised) → nothing logged.
      await call(body({ known: { brand: 'MAHOU' } }));
      expect(info).toHaveBeenCalledTimes(1);
    } finally {
      info.mockRestore();
    }
  });
});

describe('scans: GET /scans', () => {
  it('[T-api-047] newest first, limit ≤ 200, cursor continues without gaps; another user sees nothing', async () => {
    fakeVision();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const b = body({ useAi: false });
      ids.push(b.scanId);
      await call(b);
    }
    const page = (q: Record<string, string>, uid = UID) =>
      listH(apiEvent({ uid, queryStringParameters: q })).then((r) => ({
        status: r.statusCode,
        ...json<{ items: Scan[]; cursor?: string }>(r),
      }));

    const first = await page({ limit: '2' });
    expect(first.items.map((s) => s.scanId)).toEqual([ids[4], ids[3]]);
    const second = await page({ limit: '2', cursor: first.cursor! });
    const third = await page({ limit: '2', cursor: second.cursor! });
    expect([...second.items, ...third.items].map((s) => s.scanId)).toEqual([ids[2], ids[1], ids[0]]);
    expect(third.cursor).toBeUndefined();
    for (const s of first.items) expect(Scan.safeParse(s).success).toBe(true);

    expect((await page({})).items).toHaveLength(5);
    expect((await page({ limit: '200' })).status).toBe(200);
    expect((await page({ limit: '201' })).status).toBe(422);
    expect((await page({ cursor: 'garbage' })).status).toBe(400);
    expect((await page({}, 'someone-else')).items).toEqual([]);
  });
});

describe('scans: similar caps — "do you already have it?" (CAP-132, ADR-014)', () => {
  /** A cap with only brand/variant set among the scored fields, at image distance `d` from `TOP` (no hash if undefined). */
  const plain = (brand: string, variant: string | undefined, d: number | undefined, over: Partial<Cap> = {}) =>
    storeCap({
      brand,
      variant,
      producer: undefined,
      country: undefined,
      type: undefined,
      year: undefined,
      textOnCap: undefined,
      dhash: d === undefined ? undefined : flip(TOP, d),
      dhashUnderside: undefined,
      ...over,
    });
  const identified = (fields: IdentifyResult extends infer R ? (R extends { fields: infer F } ? F : never) : never) =>
    fakeVision({ status: 'identified', aiModel: 'fake-model', fields });

  it("[T-api-107] Edu's case: existing DAURA · Sin gluten, dHash over the threshold, AI says DAURA with no variant → identified with similar[0] = that cap by brand; the Scan is unchanged", async () => {
    const daura = await plain('Daura', 'Sin gluten', 25);
    await plain('Mahou', 'Clásica', 30);
    const identify = identified({ brand: 'DAURA' });

    const b = body();
    const out = AnalyseResponse.parse(json(await call(b)));
    expect(out.outcome).toBe('identified');
    expect(out.match).toBeUndefined();
    expect(out.similar).toEqual([{ capId: daura.capId, by: 'brand', hammingDistance: 25, matchingFields: 0 }]);
    expect(identify).toHaveBeenCalledTimes(1); // no extra AI call
    const [scan] = await scans();
    expect(scan).toMatchObject({ scanId: b.scanId, outcome: 'identified' });
    expect(scan).not.toHaveProperty('similar');
  });

  it('[T-api-108] dHash range: threshold < d ≤ 2 × threshold → by dhash; d > 2 × threshold not listed; d ≤ threshold stays duplicate with no similar', async () => {
    const near = await plain('Alhambra', undefined, 13); // threshold 10 + 3
    const edge = await plain('Estrella', undefined, 20); // exactly 2 × threshold
    await plain('Damm', undefined, 21); // over 2 × threshold
    identified({ brand: 'Mahou' });
    const out = AnalyseResponse.parse(json(await call(body())));
    expect(out.outcome).toBe('identified');
    expect(out.similar).toEqual([
      { capId: near.capId, by: 'dhash', hammingDistance: 13, matchingFields: 0 },
      { capId: edge.capId, by: 'dhash', hammingDistance: 20, matchingFields: 0 },
    ]);

    // A near-match within the threshold is the exact duplicate: no similar.
    await plain('Mahou', 'Clásica', 10);
    const dup = json<AnalyseResponse>(await call(body()));
    expect(dup.outcome).toBe('duplicate');
    expect(dup).not.toHaveProperty('similar');
    // Brand + variant duplicate (step 3): no similar either.
    identified({ brand: 'Alhambra' });
    const other = { ...body(), dhash: flip(TOP, 63) };
    await plain('Alhambra', 'Reserva', 40);
    identified({ brand: 'Alhambra', variant: 'reserva' });
    const dup3 = json<AnalyseResponse>(await call(other));
    expect(dup3).toMatchObject({ outcome: 'duplicate', match: { by: 'brand' } });
    expect(dup3).not.toHaveProperty('similar');
  });

  it('[T-api-109] ranking: of 5 same-brand caps the 3 with most matching fields (normalised, empty never matches) come first; ties by distance; found by both rules first', async () => {
    const ai = {
      brand: 'Mahou',
      variant: 'Cinco Estrellas',
      producer: 'Mahou San Miguel',
      country: 'ES',
      type: 'beer',
      year: 1990,
      textOnCap: '',
    } as const;
    const three = await plain('Mahou', 'Clásica', 40, { producer: 'MAHOU SAN MIGUEL', country: 'ES', type: 'beer' });
    const twoNear = await plain('Mahou', 'Maestra', 30, { country: 'ES', type: 'beer' });
    const twoFar = await plain('Mahou', 'Negra', undefined, { year: 1990, producer: 'Mahou-San Miguel' });
    await plain('Mahou', 'Sin', 25, { country: 'PT', textOnCap: '' });
    await plain('Mahou', undefined, 22);
    identified(ai);
    const out = AnalyseResponse.parse(json(await call(body())));
    expect(out.similar).toEqual([
      { capId: three.capId, by: 'brand', hammingDistance: 40, matchingFields: 3 },
      { capId: twoNear.capId, by: 'brand', hammingDistance: 30, matchingFields: 2 },
      { capId: twoFar.capId, by: 'brand', hammingDistance: 64, matchingFields: 2 },
    ]);

    // A cap found by both rules (same brand and dHash in range) outranks a better-scored brand-only cap.
    const both = await plain('Mahou', 'Roja', 15);
    const again = AnalyseResponse.parse(json(await call(body())));
    expect(again.similar?.[0]).toEqual({ capId: both.capId, by: 'brand', hammingDistance: 15, matchingFields: 0 });
    expect(again.similar?.map((s) => s.capId)).toEqual([both.capId, three.capId, twoNear.capId]);
    expect(new Set(again.similar?.map((s) => s.capId)).size).toBe(3); // no duplicates
  });

  it('[T-api-110] exclusions: a tombstoned cap, the re-identified capId and unknown brands are never listed', async () => {
    const gone = await plain('Daura', 'Sin gluten', 15);
    await repos.caps.softDelete(UID, { cap: gone }, makeHistory(gone.capId, 'deleted'));
    const self = await plain('Daura', 'Marzen', 12);
    const other = await plain('Daura', 'Lager', 40);
    identified({ brand: 'Daura' });
    const out = AnalyseResponse.parse(json(await call(body({ capId: self.capId }))));
    expect(out.outcome).toBe('identified');
    expect(out.similar?.map((s) => s.capId)).toEqual([other.capId]);

    // ADR-014 §7: "Unknown" never matches another unreadable cap by brand (only by picture).
    setRepositories((repos = createMemoryRepositories()));
    await plain('Unknown', 'Roja', 40); // same (unknown) brand, other variant: not a step-3 duplicate either
    await plain('Desconocida', undefined, 45);
    const looksLike = await plain('N/A', 'Verde', 14);
    identified({ brand: 'Unknown' });
    const unk = AnalyseResponse.parse(json(await call(body())));
    expect(unk.similar).toEqual([{ capId: looksLike.capId, by: 'dhash', hammingDistance: 14, matchingFields: 0 }]);
  });

  it('[T-api-111] unidentified (AI or useAi=false) lists only dhash candidates, with matchingFields 0; nothing similar → no similar', async () => {
    const near = await plain('Mahou', 'Clásica', 12);
    await plain('Mahou', 'Sin', 40);
    const identify = fakeVision({ status: 'unidentified', aiModel: 'fake-model', suggestions: ['Mahou'] });
    const ai = AnalyseResponse.parse(json(await call(body())));
    expect(ai).toMatchObject({ outcome: 'unidentified', suggestions: ['Mahou'] });
    expect(ai.similar).toEqual([{ capId: near.capId, by: 'dhash', hammingDistance: 12, matchingFields: 0 }]);
    expect(identify).toHaveBeenCalledTimes(1);

    const off = AnalyseResponse.parse(
      json(await call(body({ useAi: false, known: { brand: 'Mahou', variant: 'Roja' } }))),
    );
    expect(off.outcome).toBe('unidentified');
    expect(off.similar).toEqual([{ capId: near.capId, by: 'dhash', hammingDistance: 12, matchingFields: 0 }]);
    expect(identify).toHaveBeenCalledTimes(1); // useAi=false never calls the adapter

    const none = json<AnalyseResponse>(await call(body({ useAi: false, dhash: flip(TOP, 63) })));
    expect(none).toEqual({ scanId: expect.any(String), outcome: 'unidentified', suggestions: [] });
  });

  it('[T-api-112] logs carry the scan id and similar cap ids only, never field values', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const daura = await plain('Daura', 'Sin gluten', 25, { producer: 'Damm Secret Producer' });
    identified({ brand: 'DAURA', producer: 'Damm Secret Producer' });
    await call(body());
    const all = info.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    expect(all).toContain(daura.capId);
    for (const v of ['Daura', 'DAURA', 'Sin gluten', 'Damm Secret Producer']) expect(all).not.toContain(v);
  });
});

describe('scans: unknown brands never match by name (CAP-134, ADR-014 §7)', () => {
  it('[T-api-113] useAi=false + known brand "Unknown" (or Desconocida, ?, empty) vs a stored unknown cap, far dHash → unidentified, not duplicate', async () => {
    for (const stored of ['Unknown', 'Desconocida', '?'])
      await storeCap({ brand: stored, variant: undefined, dhash: flip(TOP, 40) });
    const identify = fakeVision();
    // An empty `known.brand` is refused by the contract (422) before reaching the check.
    expect((await call(body({ useAi: false, known: { brand: '' } }))).statusCode).toBe(422);
    for (const brand of ['Unknown', 'unknown', 'Desconocida', '?', ' N/A ']) {
      const out = json<AnalyseResponse>(await call(body({ useAi: false, known: { brand } })));
      expect(out, brand).toMatchObject({ outcome: 'unidentified' });
      expect(out).not.toHaveProperty('match');
    }
    expect(identify).not.toHaveBeenCalled();
    expect((await scans()).every((s) => s.outcome === 'unidentified' && !s.match)).toBe(true);
  });

  it('[T-api-114] AI answer brand "Unknown" vs a stored "Unknown" → identified; a real brand still matches by name; a dHash near-match on an unknown cap is still duplicate by dhash', async () => {
    await storeCap({ brand: 'Unknown', variant: undefined, dhash: flip(TOP, 40) });
    const identify = fakeVision({ status: 'identified', aiModel: 'fake-model', fields: { brand: 'Unknown' } });
    const unk = json<AnalyseResponse>(await call(body()));
    expect(unk).toMatchObject({ outcome: 'identified', fields: { brand: 'Unknown' } });
    expect(unk).not.toHaveProperty('match');

    // Regression: a real brand + variant still matches by name.
    const mahou = await storeCap({ brand: 'Mahou', variant: 'Clásica', dhash: flip(TOP, 40) });
    identify.mockResolvedValue({
      status: 'identified',
      aiModel: 'fake-model',
      fields: { brand: 'MAHOU', variant: 'clasica' },
    });
    expect(json<AnalyseResponse>(await call(body()))).toMatchObject({
      outcome: 'duplicate',
      match: { capId: mahou.capId, by: 'brand' },
    });
    expect(
      json<AnalyseResponse>(await call(body({ useAi: false, known: { brand: 'Mahou', variant: 'Clásica' } }))),
    ).toMatchObject({
      outcome: 'duplicate',
      match: { capId: mahou.capId, by: 'brand' },
    });

    // A picture still matches a picture: an unknown cap within the threshold is a dhash duplicate.
    const seen = await storeCap({ brand: 'Unknown', variant: undefined, dhash: flip(TOP, 5) });
    expect(json<AnalyseResponse>(await call(body({ useAi: false, known: { brand: 'Unknown' } })))).toMatchObject({
      outcome: 'duplicate',
      match: { capId: seen.capId, by: 'dhash', hammingDistance: 5 },
    });
  });
});
