// Catalogue number (CAP-148, ADR-016; data-model.md § Invariants "Catalogue number"): assigned on POST /caps from the
// per-user counter, never reused, never patchable, searchable (`q=42`), sortable (`sort=catalog`), plus the one-off
// backfill of caps created before v0.10 — all over the in-memory repositories.
import {
  type Album,
  Cap,
  type CapHistory,
  catalogCounterSk,
  lockSk,
  type AlbumLocation,
  userPk,
} from '@capcollector/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handler as createH } from '../src/handlers/caps-create.js';
import { handler as deleteH } from '../src/handlers/caps-delete.js';
import { handler as getH } from '../src/handlers/caps-get.js';
import { handler as historyH } from '../src/handlers/caps-history.js';
import { handler as listH } from '../src/handlers/caps-list.js';
import { handler as patchH } from '../src/handlers/caps-patch.js';
import { backfillCatalog, parseBackfillArgs } from '../src/lib/backfill.js';
import { Conflict } from '../src/lib/errors.js';
import { newId } from '../src/lib/ids.js';
import { setRepositories } from '../src/lib/repo/index.js';
import { type InMemoryCapRepository, createMemoryRepositories } from '../src/lib/repo/memory.js';
import type { Repositories } from '../src/lib/repo/types.js';
import { useAwsTestEnv } from './support/aws-env.js';
import { FIXTURE_CAP, apiEvent, makeCap, makeHistory, pocket } from './support/fixtures.js';

const UID = 'apple-sub-1';
const IMAGES = { top: { key: 'u/x/top.webp', width: 800, height: 800 } };
let repos: Repositories;
let album: Album;

useAwsTestEnv();
beforeEach(async () => {
  repos = createMemoryRepositories();
  setRepositories(repos);
  const t = FIXTURE_CAP.createdAt;
  album = {
    albumId: newId(),
    letter: 'A',
    name: 'GRANDE',
    kind: 'album',
    sheets: 3,
    cols: 6,
    rows: 7,
    createdAt: t,
    updatedAt: t,
  };
  await repos.albums.put(UID, album);
});
afterEach(() => setRepositories(undefined));

const json = <T>(res: { body?: string | undefined }) => JSON.parse(res.body ?? 'null') as T;
const create = async (body: Record<string, unknown>, uid = UID) =>
  createH(apiEvent({ uid, routeKey: 'POST /caps', body: JSON.stringify({ images: IMAGES, ...body }) }));
const created = async (body: Record<string, unknown>, uid = UID) => Cap.parse(json(await create(body, uid)));
const list = async (query: Record<string, string>) =>
  json<{ items: Cap[]; cursor?: string; total?: number }>(
    await listH(apiEvent({ uid: UID, queryStringParameters: query })),
  );
const ids = (caps: Cap[]) => caps.map((c) => c.capId);
const table = () => (repos.caps as InMemoryCapRepository).table;
const counter = (uid = UID) => table().get({ pk: userPk(uid), sk: catalogCounterSk })?.last;

/** A pre-v0.10 cap written straight to the repository: no catalogNo. */
async function legacy(over: Parameters<typeof makeCap>[0] = {}, uid = UID): Promise<Cap> {
  const cap = makeCap({ location: undefined, ...over });
  await repos.caps.put(uid, {
    cap,
    ...(cap.location?.kind === 'album' ? { albumId: album.albumId } : {}),
    history: makeHistory(cap.capId, 'created', cap.createdAt),
  });
  return cap;
}

describe('catalogue number on POST /caps', () => {
  it('[T-api-121] two creates get 1 then 2; after a deletion the next create gets 3 and the tombstone keeps its number; per user', async () => {
    const a = await created({ brand: 'Mahou' });
    const b = await created({ brand: 'Alhambra' });
    expect([a.catalogNo, b.catalogNo]).toEqual([1, 2]);
    expect(Cap.parse(json(await getH(apiEvent({ uid: UID, pathParameters: { capId: a.capId } })))).catalogNo).toBe(1);

    expect((await deleteH(apiEvent({ uid: UID, pathParameters: { capId: b.capId } }))).statusCode).toBe(204);
    const c = await created({ brand: 'Estrella' });
    expect(c.catalogNo).toBe(3);
    expect((await repos.caps.get(UID, b.capId))?.catalogNo).toBe(2);
    expect(counter()).toBe(3);

    // Numbers are per user (ADR-016 Consequences): another user's first cap is 1.
    expect((await created({ brand: 'Mahou' }, 'other-user')).catalogNo).toBe(1);
  });

  it('[T-api-122] a create that fails after taking a number (pocket 409) burns it: the next create skips it; a 404 album does not', async () => {
    const first = await created({ brand: 'Mahou', location: pocket(1, 1) });
    expect(first.catalogNo).toBe(1);
    const taken = await create({ brand: 'Alhambra', location: pocket(1, 1) });
    expect(taken.statusCode).toBe(409);
    expect(counter()).toBe(2);
    expect((await create({ brand: 'Alhambra', location: pocket(1, 1, 'Q') })).statusCode).toBe(404);
    const next = await created({ brand: 'Alhambra', location: pocket(1, 2) });
    expect(next.catalogNo).toBe(3);
    expect((await repos.caps.listAll(UID)).map((c) => c.catalogNo).sort()).toEqual([1, 3]);
  });

  it('[T-api-123] PATCH with catalogNo → 422 on body.catalogNo; the number and the history stay as they were', async () => {
    const cap = await created({ brand: 'Mahou' });
    const res = await patchH(
      apiEvent({ uid: UID, pathParameters: { capId: cap.capId }, body: JSON.stringify({ catalogNo: 7 }) }),
    );
    expect(res.statusCode).toBe(422);
    expect(json<{ errors: { path: string }[] }>(res).errors.map((e) => e.path)).toEqual(['body.catalogNo']);
    expect((await repos.caps.get(UID, cap.capId))?.catalogNo).toBe(1);
    const history = json<CapHistory[]>(await historyH(apiEvent({ uid: UID, pathParameters: { capId: cap.capId } })));
    expect(history.map((h) => h.action)).toEqual(['created']);
  });
});

describe('GET /caps by catalogue number', () => {
  it('[T-api-124] q=42, 0042, #42, Nº 42, No. 42 → only cap 42 (not a cap with 42 in its text); q=Mahou and q=A·3·17 unchanged; includeDeleted applies', async () => {
    for (let i = 1; i <= 41; i++) await repos.caps.nextCatalogNo(UID);
    const target = await created({ brand: 'Alhambra', location: pocket(2, 5) });
    expect(target.catalogNo).toBe(42);
    const decoy = await created({ brand: 'Mahou', textOnCap: 'SINCE 42', location: pocket(3, 17) });
    expect(decoy.catalogNo).toBe(43);

    for (const q of ['42', '0042', '#42', 'Nº 42', 'No. 42', ' nº42 ']) {
      expect(ids((await list({ q })).items), q).toEqual([target.capId]);
    }
    expect(ids((await list({ q: 'Mahou' })).items)).toEqual([decoy.capId]);
    expect(ids((await list({ q: 'A·3·17' })).items)).toEqual([decoy.capId]);
    expect(ids((await list({ q: '999' })).items)).toEqual([]);
    // Combined with the other filters: AND, as with free text.
    expect(ids((await list({ q: '42', brand: 'Mahou' })).items)).toEqual([]);

    await deleteH(apiEvent({ uid: UID, pathParameters: { capId: target.capId } }));
    expect((await list({ q: '42' })).items).toEqual([]);
    expect(ids((await list({ q: '42', includeDeleted: 'true' })).items)).toEqual([target.capId]);
  });

  it('[T-api-125] sort=catalog: ascending, caps without a number last, pagination keeps the order; a cursor of another sort → 400', async () => {
    const old1 = await legacy({ brand: 'Zeta' });
    const old2 = await legacy({ brand: 'Alfa' });
    const numbered: Cap[] = [];
    for (const brand of ['Mahou', 'Alhambra', 'Estrella', 'Damm', 'Ámbar']) numbered.push(await created({ brand }));
    const expected = [...ids(numbered), ...[old1.capId, old2.capId].sort()];

    const all = await list({ sort: 'catalog' });
    expect(ids(all.items)).toEqual(expected);
    expect(all.items.map((c) => c.catalogNo)).toEqual([1, 2, 3, 4, 5, undefined, undefined]);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ sort: 'catalog', limit: '3', ...(cursor ? { cursor } : {}) });
      seen.push(...ids(page.items));
      cursor = page.cursor;
    } while (cursor);
    expect(seen).toEqual(expected);

    const brandCursor = (await list({ sort: 'brand', limit: '1' })).cursor!;
    const res = await listH(apiEvent({ uid: UID, queryStringParameters: { sort: 'catalog', cursor: brandCursor } }));
    expect(res.statusCode).toBe(400);
  });
});

describe('catalogue backfill (backfill:catalog)', () => {
  it('[T-api-126] numbers caps in createdAt then capId order after the counter, tombstones included; HIST# with source system; counter set; second run is a no-op', async () => {
    // Created out of order on purpose: numbering follows createdAt, not insertion.
    const c = await legacy({ brand: 'C', createdAt: '2024-03-01T00:00:00.000Z', location: pocket(1, 4) });
    const a = await legacy({ brand: 'A', createdAt: '2022-01-01T00:00:00.000Z' });
    const sameTs = '2023-06-01T00:00:00.000Z';
    const b1 = await legacy({ brand: 'B1', createdAt: sameTs });
    const b2 = await legacy({ brand: 'B2', createdAt: sameTs });
    const [bFirst, bSecond] = [b1, b2].sort((x, y) => (x.capId < y.capId ? -1 : 1));
    const gone = await legacy({ brand: 'Gone', createdAt: '2025-01-01T00:00:00.000Z' });
    await deleteH(apiEvent({ uid: UID, pathParameters: { capId: gone.capId } }));
    // A cap made after the deploy, before the backfill, already holds number 1 (ADR-016 §4).
    const fresh = await created({ brand: 'Fresh' });
    expect(fresh.catalogNo).toBe(1);
    const otherOld = await legacy({ brand: 'Other' }, 'other-user');

    const lines: string[] = [];
    const report = await backfillCatalog(repos, { dryRun: false, log: (l) => lines.push(l) });

    const order = [a, bFirst!, bSecond!, c, gone];
    expect(report.assignments).toEqual([
      ...order.map((cap, i) => ({ capId: cap.capId, catalogNo: i + 2 })),
      { capId: otherOld.capId, catalogNo: 1 },
    ]);
    expect(report).toMatchObject({ dryRun: false, users: 2, alreadyNumbered: 1 });
    for (const [i, cap] of order.entries()) {
      const stored = (await repos.caps.get(UID, cap.capId))!;
      expect(stored.catalogNo).toBe(i + 2);
      expect(Date.parse(stored.updatedAt)).toBeGreaterThan(Date.parse(cap.updatedAt));
      const hist = await repos.caps.history(cap.capId);
      expect(hist.at(-1)).toMatchObject({
        source: 'system',
        action: 'updated',
        changes: [{ field: 'catalogNo', to: i + 2 }],
        ts: stored.updatedAt,
      });
    }
    expect((await repos.caps.get(UID, gone.capId))?.deletedAt).toBeDefined();
    expect(counter()).toBe(6);
    expect(counter('other-user')).toBe(1);
    // The located cap keeps its pocket lock and sheet entry.
    expect(table().get({ pk: userPk(UID), sk: lockSk(album.albumId, pocket(1, 4) as AlbumLocation) })?.capId).toBe(
      c.capId,
    );
    expect((await repos.caps.listGsi1(album.albumId, 1)).map((e) => e.capId)).toEqual([c.capId]);
    // Logs carry ids and numbers only: never the uid, a brand or any other field.
    expect(lines.join('\n')).not.toMatch(/apple-sub-1|other-user|Fresh|Gone/);
    expect(lines).toContain(`${a.capId} → 2`);
    expect(lines.at(-1)).toBe('numbered 6 caps (1 already numbered) across 2 users');

    // New creates continue after the backfilled numbers.
    expect((await created({ brand: 'Next' })).catalogNo).toBe(7);

    const again = await backfillCatalog(repos, { dryRun: false });
    expect(again.assignments).toEqual([]);
    expect(again.alreadyNumbered).toBe(8);
    expect((await repos.caps.history(a.capId)).length).toBe(2);
  });

  it('[T-api-127] --dry-run prints capId → n and the totals and writes nothing; the CLI accepts only --dry-run', async () => {
    const a = await legacy({ brand: 'A', createdAt: '2022-01-01T00:00:00.000Z' });
    const b = await legacy({ brand: 'B', createdAt: '2023-01-01T00:00:00.000Z' });
    const before = await repos.caps.listAll(UID, { includeDeleted: true });
    const lines: string[] = [];
    const report = await backfillCatalog(repos, { dryRun: true, log: (l) => lines.push(l) });
    expect(report.assignments).toEqual([
      { capId: a.capId, catalogNo: 1 },
      { capId: b.capId, catalogNo: 2 },
    ]);
    expect(lines).toEqual([
      'user 1/1: 2 to number, counter at 0',
      `${a.capId} → 1`,
      `${b.capId} → 2`,
      'dry run: would number 2 caps (0 already numbered) across 1 users',
    ]);
    expect(await repos.caps.listAll(UID, { includeDeleted: true })).toEqual(before);
    expect(counter()).toBeUndefined();
    expect((await repos.caps.history(a.capId)).length).toBe(1);
    // Without a log function it still runs silently.
    expect((await backfillCatalog(repos, { dryRun: true })).assignments).toHaveLength(2);

    expect(parseBackfillArgs([])).toEqual({ dryRun: false });
    expect(parseBackfillArgs(['--dry-run'])).toEqual({ dryRun: true });
    expect(() => parseBackfillArgs(['--dryrun'])).toThrow(/unknown argument/);
  });

  it('[T-api-128] one transaction per cap: a moved counter, an already-numbered cap or a changed cap → Conflict and nothing of it is written', async () => {
    const cap = await legacy({ brand: 'A' });
    const ts = new Date(Date.parse(cap.updatedAt) + 1).toISOString();
    const write = (n: number) => ({
      cap: { ...cap, catalogNo: n, updatedAt: ts },
      history: { capId: cap.capId, ts, source: 'system' as const, action: 'updated' as const, changes: [] },
    });

    // Counter moved meanwhile (a create took 1): expecting 0 fails.
    await repos.caps.nextCatalogNo(UID);
    await expect(repos.caps.assignCatalogNo(UID, { cap }, write(1), 0)).rejects.toBeInstanceOf(Conflict);
    // Stale cap: updatedAt no longer matches.
    const stale = { ...cap, updatedAt: '2020-01-01T00:00:00.000Z' };
    await expect(repos.caps.assignCatalogNo(UID, { cap: stale }, write(2), 1)).rejects.toBeInstanceOf(Conflict);
    expect((await repos.caps.get(UID, cap.capId))?.catalogNo).toBeUndefined();
    expect(await repos.caps.history(cap.capId)).toHaveLength(1);
    expect(counter()).toBe(1);

    await repos.caps.assignCatalogNo(UID, { cap }, write(2), 1);
    expect((await repos.caps.get(UID, cap.capId))?.catalogNo).toBe(2);
    // Already numbered: same updatedAt as stored, but the cap has a number now.
    const numbered = (await repos.caps.get(UID, cap.capId))!;
    const { catalogNo: _n, ...unnumbered } = numbered;
    await expect(
      repos.caps.assignCatalogNo(
        UID,
        { cap: unnumbered },
        {
          cap: { ...numbered, catalogNo: 3, updatedAt: new Date(Date.parse(ts) + 1).toISOString() },
          history: makeHistory(cap.capId, 'updated'),
        },
        2,
      ),
    ).rejects.toBeInstanceOf(Conflict);
    // A number that does not follow the counter is a programming error, refused before any write.
    await expect(repos.caps.assignCatalogNo(UID, { cap }, write(9), 2)).rejects.toThrow(/follow the counter/);
    expect(counter()).toBe(2);
  });
});
