// "¿Ya la tienes?" (CAP-133; ADR-014 §3–§4; SCREENS.md #3, #4 and #5): the banner of `AnalyseResponse.similar` in AI
// review and after "Identify with AI" in Manual entry — no banner without candidates; one tile per candidate with
// brand · variant, location code or "no location" and the short ID; the details sheet; "Es esta" → Already in
// collection for that cap carrying the scan (Back restores the review); "Es otra" hides it and Save is unchanged;
// Already in collection shows the stored cap's code and short ID.
import { AnalyseRequest, type AnalyseResponse, type ImageRef, type SimilarCap } from '@capcollector/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient, RequestOptions } from '../src/api/client';
import { HttpError } from '../src/api/errors';
import type { CaptureSession } from '../src/capture/context';
import type { AppContext } from '../src/context';
import { t } from '../src/i18n/i18n';
import type { CapPhoto } from '../src/images/resize';
import { matchRoute } from '../src/router/routes';
import { CapForm, ScanReviewScreen } from '../src/screens/cap-form-screen';
import { ScanDuplicateScreen } from '../src/screens/scan-duplicate-screen';
import { ulid, wireCap } from './support/caps';
import { fakeApi, fakeCropCheck, fakePlatform, flush, shellContext } from './support/fakes';

const SCAN_ID = ulid(80);
const PLACED = ulid(81);
const LOOSE = ulid(82);
const MISSING = ulid(83);
const TOP_HASH = 'f0f0f03030f0f0f0';

const photo = (dhash = TOP_HASH): CapPhoto => ({
  blob: new Blob([new Uint8Array(900)], { type: 'image/webp' }),
  width: 1024,
  height: 1024,
  dhash,
});
const ref: ImageRef = { key: `u1/${SCAN_ID}/top.webp`, width: 1024, height: 1024, bytes: 900 };

const CAPS: Record<string, Record<string, unknown>> = {
  [PLACED]: wireCap(81, {
    brand: 'Daura',
    variant: 'Sin gluten',
    location: { kind: 'album', album: 'A', sheet: 3, pocket: 17 },
    imageUrls: { top: 'https://img.test/daura.webp' },
  }),
  [LOOSE]: wireCap(82, { brand: 'Daura', variant: 'Märzen' }),
};

const candidate = (capId: string, extra: Partial<SimilarCap> = {}): SimilarCap => ({
  capId,
  by: 'brand',
  hammingDistance: 22,
  matchingFields: 0,
  ...extra,
});

const identified = (similar?: SimilarCap[]): AnalyseResponse => ({
  scanId: SCAN_ID,
  outcome: 'identified',
  fields: { brand: 'Daura', variant: 'Sin gluten', country: 'ES', type: 'beer' },
  confidence: { brand: 0.95, variant: 0.9, country: 0.9, type: 0.9 },
  aiModel: 'haiku-vision',
  suggestions: [],
  ...(similar ? { similar } : {}),
});

interface Call {
  path: string;
  method: string;
  body: unknown;
}

async function setup(analysed?: (body: AnalyseRequest) => AnalyseResponse) {
  const calls: Call[] = [];
  const request = vi.fn(async <T>(path: string, opts: RequestOptions<T>): Promise<T> => {
    const method = opts.method ?? 'GET';
    calls.push({ path, method, body: opts.body });
    let answer: unknown;
    const id = /^\/caps\/([0-9A-Z]{26})$/.exec(path)?.[1];
    if (id !== undefined && method === 'GET') {
      const cap = CAPS[id];
      if (!cap) throw new HttpError(404);
      answer = cap;
    } else if (path === '/uploads') {
      answer = { key: ref.key, url: 'https://s3.test/put', expiresAt: '2030-01-01T00:00:00.000Z' };
    } else if (path === '/scans/analyse' && analysed) answer = analysed(opts.body as AnalyseRequest);
    else if (path.startsWith('/caps?')) answer = { items: [] };
    else if (path === '/caps' && method === 'POST') answer = { ...wireCap(90), ...(opts.body as object) };
    const parsed = opts.schema.safeParse(answer);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  });
  const platform = fakePlatform('native');
  const ctx: AppContext = {
    ...(await shellContext({ api: fakeApi({ request: request as ApiClient['request'] }), platform })),
    navigate: vi.fn(),
    skipSignIn: vi.fn(),
  };
  return { ctx, calls, platform };
}

const scan = (response: AnalyseResponse): CaptureSession => ({
  scanId: SCAN_ID,
  useAi: true,
  top: { photo: photo(), ref },
  response,
});

async function settle(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await flush();
}
const $ = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T => {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};
function review(ctx: AppContext): HTMLElement {
  const el = ScanReviewScreen(ctx, matchRoute('/scan/review') as never);
  document.body.replaceChildren(el);
  return el;
}
const banner = (root: ParentNode) => root.querySelector<HTMLElement>('[data-similar]');
const capGets = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && /^\/caps\/[0-9A-Z]{26}$/.test(c.path));

afterEach(() => document.body.replaceChildren());

describe('"¿Ya la tienes?" banner (CAP-133)', () => {
  it('[T-app-273] there is no banner and no cap lookup when similar is empty or absent', async () => {
    for (const similar of [[], undefined]) {
      const { ctx, calls } = await setup();
      ctx.capture.start(scan(identified(similar)));
      const el = review(ctx);
      await settle();
      expect(banner(el)).toBeNull();
      expect(capGets(calls)).toHaveLength(0);
      expect(el.querySelector('form')).not.toBeNull();
    }
  });

  it('[T-app-274] two candidates give two tiles with brand · variant, code or "no location", short ID and matching count', async () => {
    const { ctx, calls } = await setup();
    ctx.capture.start(
      scan(
        identified([candidate(PLACED, { matchingFields: 3 }), candidate(LOOSE, { by: 'dhash', hammingDistance: 14 })]),
      ),
    );
    const el = review(ctx);
    await settle();
    const box = $(el, '[data-similar]');
    expect(box.hidden).toBe(false);
    expect($(box, '.similar-heading').textContent).toBe(t('similar.title'));
    // Fetched with the existing GET /caps/{id}, one per candidate.
    expect(capGets(calls).map((c) => c.path)).toEqual([`/caps/${PLACED}`, `/caps/${LOOSE}`]);
    const tiles = [...box.querySelectorAll<HTMLElement>('.similar-tile')];
    expect(tiles.map((tile) => tile.dataset.capId)).toEqual([PLACED, LOOSE]);
    const [placed, loose] = tiles;
    if (!placed || !loose) throw new Error('missing tiles');
    expect($(placed, '.similar-title').textContent).toBe(`Daura${t('collection.separator')}Sin gluten`);
    expect($(placed, '[data-location]').textContent).toBe('A·3·17');
    expect($(placed, '[data-short-id]').textContent).toBe(`…${PLACED.slice(-6)}`);
    expect($(placed, 'img.similar-thumb').getAttribute('src')).toBe('https://img.test/daura.webp');
    expect($(placed, '[data-matching]').textContent).toBe(t('similar.matching', { count: 3 }));
    expect($(loose, '.similar-title').textContent).toBe(`Daura${t('collection.separator')}Märzen`);
    expect($(loose, '[data-location]').textContent).toBe(t('similar.noLocation'));
    expect($(loose, '[data-short-id]').textContent).toBe(`…${LOOSE.slice(-6)}`);
    expect(loose.querySelector('[data-matching]')).toBeNull(); // fewer than 2 matching fields

    // A candidate whose cap can't be loaded is left out; none loaded → the banner stays hidden.
    const one = await setup();
    one.ctx.capture.start(scan(identified([candidate(MISSING), candidate(LOOSE)])));
    const el2 = review(one.ctx);
    await settle();
    expect([...el2.querySelectorAll<HTMLElement>('.similar-tile')].map((x) => x.dataset.capId)).toEqual([LOOSE]);
    const none = await setup();
    none.ctx.capture.start(scan(identified([candidate(MISSING)])));
    const el3 = review(none.ctx);
    await settle();
    expect(banner(el3)?.hidden).toBe(true);
  });

  it('[T-app-275] Es esta opens Already in collection for that capId carrying the scan; Back restores the review as left', async () => {
    const { ctx, calls } = await setup();
    const response = identified([candidate(LOOSE, { by: 'dhash', hammingDistance: 14 }), candidate(PLACED)]);
    ctx.capture.start(scan(response));
    const el = review(ctx);
    await settle();
    const notes = $<HTMLTextAreaElement>(el, '#cap-notes');
    notes.value = 'from the fair';
    notes.dispatchEvent(new Event('input'));

    // Tapping the tile opens its details in a sheet; the form stays as it is.
    $(el, `.similar-tile[data-cap-id="${PLACED}"] [data-action="similar-open"]`).click();
    const sheet = $(document.body, `.similar-sheet[data-cap-id="${PLACED}"]`);
    expect(sheet.textContent).toContain('A·3·17');
    expect(el.isConnected).toBe(true);
    $(sheet, '[data-action="close"]').click();
    expect(document.querySelector('.similar-sheet')).toBeNull();
    expect(ctx.navigate).not.toHaveBeenCalled();

    // Es esta from the sheet.
    $(el, `.similar-tile[data-cap-id="${PLACED}"] [data-action="similar-open"]`).click();
    $(document.body, '.similar-sheet [data-action="similar-choose"]').click();
    expect(ctx.navigate).toHaveBeenCalledWith('/scan/duplicate');
    const session = ctx.capture.current();
    expect(session?.scanId).toBe(SCAN_ID);
    expect(session?.top?.ref).toEqual(ref);
    expect(session?.response).toMatchObject({
      scanId: SCAN_ID,
      outcome: 'duplicate',
      match: { capId: PLACED, by: 'brand', hammingDistance: 22 },
      fields: response.fields,
    });
    expect(session?.response).not.toHaveProperty('similar');
    expect(calls.some((c) => c.path === '/caps' && c.method === 'POST')).toBe(false);

    // Already in collection for that cap, as from a duplicate: the reason says the owner chose it.
    const dup = ScanDuplicateScreen(ctx, matchRoute('/scan/duplicate') as never);
    document.body.replaceChildren(dup);
    await settle();
    expect($(dup, '.duplicate-reason').textContent).toBe(t('scanDuplicate.chosen'));
    // CAP-149: the albums follow the cap, for the pocket's "Fila · Columna".
    expect(
      calls
        .filter((c) => c.method === 'GET')
        .map((c) => c.path)
        .slice(-2),
    ).toEqual([`/caps/${PLACED}`, '/albums']);
    expect(dup.querySelector('[data-action="update"], .duplicate-actions button')).not.toBeNull();

    // Back: AI review again, with the AI's answer, the banner and what was typed.
    const back = review(ctx);
    await settle();
    expect(ctx.capture.current()?.response?.outcome).toBe('identified');
    expect(ctx.capture.current()?.similarFrom).toBeUndefined();
    expect($<HTMLTextAreaElement>(back, '#cap-notes').value).toBe('from the fair');
    expect($<HTMLInputElement>(back, '#cap-brand').value).toBe('Daura');
    expect(back.querySelectorAll('.similar-tile')).toHaveLength(2);

    // Es esta straight on a tile works the same.
    $(back, `.similar-tile[data-cap-id="${LOOSE}"] > [data-action="similar-choose"]`).click();
    expect(ctx.capture.current()?.response?.match).toEqual({ capId: LOOSE, by: 'dhash', hammingDistance: 14 });
  });

  it('[T-app-276] Es otra hides the banner and Save posts the cap as before', async () => {
    const { ctx, calls } = await setup();
    ctx.capture.start(scan(identified([candidate(PLACED)])));
    const el = review(ctx);
    await settle();
    $(el, '[data-action="similar-other"]').click();
    expect(banner(el)).toBeNull();
    for (const button of el.querySelectorAll<HTMLButtonElement>('[data-confirm]')) button.click();
    el.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    const post = calls.find((c) => c.path === '/caps' && c.method === 'POST');
    expect(post?.body).toMatchObject({ brand: 'Daura', variant: 'Sin gluten', source: 'bedrock:haiku-vision' });
    expect(post?.body).not.toHaveProperty('variantOf');
    expect(ctx.navigate).toHaveBeenCalledWith(`/cap/${ulid(90)}`);
  });

  it('[T-app-277] after Identify with AI the banner shows in Manual entry too, and Es esta keeps what was typed', async () => {
    const similar = [candidate(PLACED, { matchingFields: 2 })];
    const { ctx, platform } = await setup((body) => ({ ...identified(similar), scanId: body.scanId }));
    const check = fakeCropCheck(() => photo());
    const put = vi.fn(async () => new Response(null, { status: 200 }));
    const el = CapForm(ctx, { mode: 'empty', check, put });
    document.body.replaceChildren(el);
    expect(banner(el)).toBeNull();
    const notes = $<HTMLTextAreaElement>(el, '#cap-notes');
    notes.value = 'swap meet';
    notes.dispatchEvent(new Event('input'));
    vi.mocked(platform.pickFiles).mockResolvedValueOnce([new File(['x'], 'top.jpg')]);
    $(el, '[data-pick="top:library"]').click();
    await settle();
    $(el, '.crop-sheet [data-action="use-photo"]').click();
    await settle();
    $(el, '[data-action="identify"]').click();
    await settle();
    const tile = $(el, `[data-similar] .similar-tile[data-cap-id="${PLACED}"]`);
    expect($(tile, '[data-matching]').textContent).toBe(t('similar.matching', { count: 2 }));
    expect($<HTMLInputElement>(el, '#cap-brand').value).toBe('Daura');

    $(tile, ':scope > [data-action="similar-choose"]').click();
    expect(ctx.navigate).toHaveBeenCalledWith('/scan/duplicate');
    const session = ctx.capture.current();
    expect(session?.response).toMatchObject({ outcome: 'duplicate', match: { capId: PLACED } });
    expect(session?.draft?.notes).toBe('swap meet');
    expect(window.location.pathname + window.location.search).toBe(`/new?scanId=${session?.scanId ?? ''}`);
  });

  it('[T-app-278] Already in collection shows the stored cap’s location code, or "no location", and its short ID', async () => {
    for (const [capId, code] of [
      [PLACED, 'A·3·17'],
      [LOOSE, t('similar.noLocation')],
    ] as const) {
      const { ctx } = await setup();
      ctx.capture.start(
        scan({
          scanId: SCAN_ID,
          outcome: 'duplicate',
          match: { capId, by: 'dhash', hammingDistance: 4 },
          suggestions: [],
        }),
      );
      const el = ScanDuplicateScreen(ctx, matchRoute('/scan/duplicate') as never);
      document.body.replaceChildren(el);
      await settle();
      const figure = $(el, '[data-photo="stored"]');
      expect($(figure, '[data-location]').textContent).toBe(code);
      expect($(figure, '[data-short-id]').textContent).toBe(`…${capId.slice(-6)}`);
      expect($(el, '.duplicate-reason').textContent).toBe(t('scanDuplicate.byImage', { distance: 4 }));
    }
  });
});
