// "Identify with AI" in Manual entry (CAP-130; SCREENS.md #5; ADR-003/004): the button appears once a top photo picked
// in the form is crop-checked and uploaded (never in edit), runs one `POST /scans/analyse` with `useAi: true`, the
// photo's dHash and `known` = what was typed, and then: duplicate → Already in collection (Back reopens the form as it
// was); identified → only untyped fields filled, marked, and Save carries `bedrock:<model>`, `dhash`, `aiModel`;
// unidentified → a message and the form unchanged. One call per photo.
import { AnalyseRequest, Cap, type AnalyseResponse } from '@capcollector/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient, RequestOptions } from '../src/api/client';
import type { AppContext } from '../src/context';
import { t } from '../src/i18n/i18n';
import type { CapPhoto } from '../src/images/resize';
import { matchRoute } from '../src/router/routes';
import { CapForm, NewCapScreen } from '../src/screens/cap-form-screen';
import { ulid, wireCap } from './support/caps';
import { fakeApi, fakeCropCheck, fakePlatform, flush, shellContext } from './support/fakes';

const KEYS = ['u1/01JBF70A1B2C3D4E5F6G7H8J9K/top.webp', 'u1/01JBF70A1B2C3D4E5F6G7H8J9M/top.webp'];
const photo = (dhash: string): CapPhoto => ({
  blob: new Blob([new Uint8Array(1000)], { type: 'image/webp' }),
  width: 1024,
  height: 1024,
  dhash,
});
const HASHES = ['f0f0f03030f0f0f0', '0f0f0fcfcf0f0f0f'];

async function settle(times = 10): Promise<void> {
  for (let i = 0; i < times; i++) await flush();
}
const $ = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T => {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};

interface Call {
  path: string;
  method: string;
  body: unknown;
}

/** Manual entry with a fake API; `analysed` answers each `POST /scans/analyse` in turn. */
async function manualEntry(analysed: ((body: AnalyseRequest) => AnalyseResponse | Error)[] = []) {
  const calls: Call[] = [];
  let uploads = 0;
  let analyses = 0;
  const request = vi.fn(async <T>(path: string, opts: RequestOptions<T>): Promise<T> => {
    const method = opts.method ?? 'GET';
    calls.push({ path, method, body: opts.body });
    let answer: unknown;
    if (path === '/uploads') {
      answer = { key: KEYS[uploads++ % 2], url: 'https://s3.test/put', expiresAt: '2030-01-01T00:00:00.000Z' };
    } else if (path === '/scans/analyse') {
      const result = analysed[analyses++]?.(opts.body as AnalyseRequest);
      if (result instanceof Error) throw result;
      answer = result;
    } else if (path.startsWith('/caps?')) answer = { items: [] };
    else if (path === '/caps' && method === 'POST') answer = { ...wireCap(7), ...(opts.body as object) };
    const parsed = opts.schema.safeParse(answer);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  });
  const platform = fakePlatform('web');
  const api = fakeApi({ request: request as ApiClient['request'] });
  const ctx: AppContext = { ...(await shellContext({ api, platform })), navigate: vi.fn(), skipSignIn: vi.fn() };
  let next = 0;
  const check = fakeCropCheck(() => photo(HASHES[next++ % 2] ?? ''));
  const put = vi.fn(async () => new Response(null, { status: 200 }));
  const el = CapForm(ctx, { mode: 'empty', check, put });
  document.body.replaceChildren(el);
  const type = (name: string, value: string) => {
    const input = $<HTMLInputElement>(el, `#cap-${name}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const addTopPhoto = async () => {
    vi.mocked(platform.pickFiles).mockResolvedValueOnce([new File(['x'], 'top.jpg')]);
    $(el, '[data-pick="top:library"]').click();
    await settle();
    $(el, '.crop-sheet [data-action="use-photo"]').click();
    await settle();
  };
  const identifyButton = () => el.querySelector<HTMLButtonElement>('[data-action="identify"]');
  const analyseBodies = () => calls.filter((c) => c.path === '/scans/analyse').map((c) => c.body as AnalyseRequest);
  return { el, ctx, calls, type, addTopPhoto, identifyButton, analyseBodies };
}

const identified = (body: AnalyseRequest): AnalyseResponse => ({
  scanId: body.scanId,
  outcome: 'identified',
  fields: { brand: 'Mahou', variant: 'Clásica', country: 'ES', type: 'beer', year: 1998, producer: 'Mahou-San Miguel' },
  confidence: { brand: 0.95, variant: 0.4, country: 0.9 },
  aiModel: 'eu.anthropic.claude-haiku-test',
  suggestions: [],
});

afterEach(() => document.body.replaceChildren());

describe('Identify with AI in Manual entry (CAP-130)', () => {
  it('[T-app-264] the button is hidden without a photo and in edit mode, and shows once a top photo is uploaded', async () => {
    const m = await manualEntry();
    expect(m.identifyButton()).toBeNull();
    await m.addTopPhoto();
    expect(m.identifyButton()?.textContent).toBe(t('form.identify'));
    expect(m.identifyButton()?.disabled).toBe(false);

    const edit = CapForm(m.ctx, { mode: 'edit', cap: Cap.parse(wireCap(5)) });
    expect(edit.querySelector('[data-action="identify"]')).toBeNull();
  });

  it('[T-app-265] the analyse call carries useAi: true, the photo dHash and known from the typed brand', async () => {
    const m = await manualEntry([identified]);
    m.type('brand', 'Mahou');
    await m.addTopPhoto();
    m.identifyButton()?.click();
    await settle();
    const [body] = m.analyseBodies();
    expect(AnalyseRequest.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      useAi: true,
      dhash: HASHES[0],
      imageKeys: { top: KEYS[0] },
      known: { brand: 'Mahou' },
      language: 'en',
    });
    expect(body?.scanId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('[T-app-266] a duplicate opens Already in collection for the match; Back reopens the form with its values and photo', async () => {
    const match = { capId: ulid(9), hammingDistance: 3, by: 'dhash' as const };
    const m = await manualEntry([(body) => ({ scanId: body.scanId, outcome: 'duplicate', match, suggestions: [] })]);
    m.type('brand', 'Mi marca');
    m.type('notes', 'from the fair');
    await m.addTopPhoto();
    m.identifyButton()?.click();
    await settle();
    expect(m.ctx.navigate).toHaveBeenCalledWith('/scan/duplicate');
    const session = m.ctx.capture.current();
    expect(session?.response).toMatchObject({ outcome: 'duplicate', match });
    expect(session?.top?.ref?.key).toBe(KEYS[0]);
    expect(window.location.pathname + window.location.search).toBe(`/new?scanId=${session?.scanId ?? ''}`);

    // Back: the router lands on /new?scanId=… again, which rebuilds the form from the scan context.
    const route = matchRoute('/new', `?scanId=${session?.scanId ?? ''}`);
    if (!route) throw new Error('no route');
    const back = NewCapScreen(m.ctx, route);
    expect($<HTMLInputElement>(back, '#cap-brand').value).toBe('Mi marca');
    expect($<HTMLTextAreaElement>(back, '#cap-notes').value).toBe('from the fair');
    expect(back.querySelector('[data-side="top"] img.photo-preview')).not.toBeNull();
    expect(m.calls.filter((c) => c.path === '/caps' && c.method === 'POST')).toHaveLength(0);
  });

  it('[T-app-267] identified fills only the empty fields, marked unsure where the AI doubted; a typed brand stays; Save carries the AI provenance', async () => {
    const m = await manualEntry([identified]);
    m.type('brand', 'Mi marca');
    await m.addTopPhoto();
    m.identifyButton()?.click();
    await settle();
    const value = (name: string) => m.el.querySelector<HTMLInputElement | HTMLSelectElement>(`#cap-${name}`)?.value;
    expect(value('brand')).toBe('Mi marca'); // typed: never overwritten
    expect(value('variant')).toBe('Clásica');
    expect(value('country')).toBe('ES');
    expect(value('type')).toBe('beer');
    expect(value('year')).toBe('1998'); // the AI's year replaces the "current year" default
    expect(m.el.querySelector('.field[data-field="variant"]')?.classList.contains('field--unsure')).toBe(true);
    expect(m.el.querySelector('.field[data-field="country"]')?.classList.contains('field--unsure')).toBe(false);
    expect(m.el.querySelector('[data-status="identify"]')?.textContent).toBe(t('form.identifyFilled'));

    m.el.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(20);
    const saved = m.calls.find((c) => c.path === '/caps' && c.method === 'POST')?.body;
    expect(saved).toMatchObject({
      brand: 'Mi marca',
      variant: 'Clásica',
      source: 'bedrock:eu.anthropic.claude-haiku-test',
      aiModel: 'eu.anthropic.claude-haiku-test',
      aiConfidence: 0.95,
      dhash: HASHES[0],
    });
  });

  it('[T-app-268] unidentified (or an error) shows a message and leaves the form unchanged, with the AI brand suggestions', async () => {
    const m = await manualEntry([
      (body) => ({ scanId: body.scanId, outcome: 'unidentified', suggestions: ['Mahou', 'Damm'] }),
    ]);
    await m.addTopPhoto();
    const before = m.el.querySelector<HTMLInputElement>('#cap-brand')?.value;
    m.identifyButton()?.click();
    await settle();
    expect(m.el.querySelector('[data-status="identify"]')?.textContent).toBe(t('form.identifyNone'));
    expect(m.el.querySelector<HTMLInputElement>('#cap-brand')?.value).toBe(before);
    expect([...m.el.querySelectorAll('.suggestions .suggestion')].map((s) => s.textContent)).toEqual(['Mahou', 'Damm']);
    expect(m.ctx.navigate).not.toHaveBeenCalled();

    const failing = await manualEntry([() => new Error('offline')]);
    await failing.addTopPhoto();
    failing.identifyButton()?.click();
    await settle();
    expect(failing.el.querySelector('[data-status="identify"]')?.textContent).toBe(t('form.identifyFailed'));
    expect(failing.identifyButton()?.disabled).toBe(false); // no answer yet: it can be tried again
  });

  it('[T-app-269] one call per photo: after a result the button is disabled; a new top photo enables it again', async () => {
    const m = await manualEntry([
      (body) => ({ scanId: body.scanId, outcome: 'unidentified', suggestions: [] }),
      identified,
    ]);
    await m.addTopPhoto();
    m.identifyButton()?.click();
    await settle();
    expect(m.identifyButton()?.disabled).toBe(true);
    expect(m.identifyButton()?.textContent).toBe(t('form.identified'));
    await m.addTopPhoto(); // another photo: another key
    expect(m.identifyButton()?.disabled).toBe(false);
    m.identifyButton()?.click();
    await settle();
    expect(m.analyseBodies().map((b) => [b.dhash, b.imageKeys.top])).toEqual([
      [HASHES[0], KEYS[0]],
      [HASHES[1], KEYS[1]],
    ]);

    // Offline: disabled, with the hint.
    const offline = await manualEntry();
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      await offline.addTopPhoto();
      expect(offline.identifyButton()?.disabled).toBe(true);
      expect(offline.el.querySelector('[data-offline]')?.textContent).toBe(t('form.identifyOffline'));
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
  });
});
