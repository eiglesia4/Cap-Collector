// "Pegar texto de otra IA" (CAP-139; ADR-015 §3–§4; SCREENS.md § Paste from another AI): the button in the three form
// modes, the mojibake repair on paste, `POST /extract/text { text, language }`, the tickable suggestions (empty →
// pre-ticked, different → unticked, equal → not shown), Aplicar filling only the ticked ones, edit's PATCH authored
// `external:pasted` only when something pasted is saved, 503 / 422 leaving the form as it was, notes appended.
import {
  Cap,
  ExtractTextRequest,
  type AnalyseResponse,
  type ExtractTextResponse,
  type ImageRef,
} from '@capcollector/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient, RequestOptions } from '../src/api/client';
import { HttpError, ProblemError } from '../src/api/errors';
import { pasteSuggestions } from '../src/capture/paste';
import { EMPTY_VALUES } from '../src/cap/form-model';
import type { AppContext } from '../src/context';
import { language, t } from '../src/i18n/i18n';
import { countryName } from '../src/i18n/countries';
import { TYPE_LABEL } from '../src/i18n/labels';
import type { CapPhoto } from '../src/images/resize';
import { CapForm, type CapFormOptions } from '../src/screens/cap-form-screen';
import { ulid, wireCap } from './support/caps';
import { fakeApi, fakePlatform, flush, shellContext } from './support/fakes';

const SCAN_ID = ulid(91);
const CAP_ID = ulid(5);
const GEMINI = 'Esta chapa corresponde probablemente a la cerveza Del RÃ­o. Elaborador: Cervezas Arriaca (EspaÃ±a).';
const REPAIRED = 'Esta chapa corresponde probablemente a la cerveza Del Río. Elaborador: Cervezas Arriaca (España).';

const ANSWER: ExtractTextResponse = {
  fields: { brand: 'Del Río', variant: 'Cerveza Suave', producer: 'Cervezas Arriaca', country: 'ES', type: 'beer' },
  confidence: { brand: 0.9 },
  notes: 'Crown maker: Pelliconi. Mexican Style.',
  aiModel: 'haiku-text',
};

const photo: CapPhoto = {
  blob: new Blob([new Uint8Array(9)], { type: 'image/webp' }),
  width: 1024,
  height: 1024,
  dhash: 'f0f0f03030f0f0f0',
};
const ref: ImageRef = { key: `u1/${SCAN_ID}/top.webp`, width: 1024, height: 1024, bytes: 900 };

interface Call {
  path: string;
  method: string;
  body: unknown;
}

async function setup(extract: () => ExtractTextResponse | Error = () => ANSWER) {
  const calls: Call[] = [];
  const request = vi.fn(async <T>(path: string, opts: RequestOptions<T>): Promise<T> => {
    const method = opts.method ?? 'GET';
    calls.push({ path, method, body: opts.body });
    let answer: unknown;
    if (path === '/extract/text') {
      const result = extract();
      if (result instanceof Error) throw result;
      answer = result;
    } else if (path.startsWith('/caps?')) answer = { items: [] };
    else if (path === `/caps/${CAP_ID}` && method === 'PATCH') answer = { ...wireCap(5), ...(opts.body as object) };
    else if (path === '/caps' && method === 'POST') answer = { ...wireCap(9), ...(opts.body as object) };
    const parsed = opts.schema.safeParse(answer);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  });
  const ctx: AppContext = {
    ...(await shellContext({
      api: fakeApi({ request: request as ApiClient['request'] }),
      platform: fakePlatform('web'),
    })),
    navigate: vi.fn(),
    skipSignIn: vi.fn(),
  };
  return { ctx, calls };
}

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await flush();
}
const $ = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T => {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};
const value = (el: ParentNode, name: string) => $<HTMLInputElement>(el, `#cap-${name}`).value;
const type = (el: ParentNode, name: string, text: string) => {
  const input = $<HTMLInputElement>(el, `#cap-${name}`);
  input.value = text;
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input'));
};
const submit = (el: ParentNode) => $(el, 'form').dispatchEvent(new Event('submit', { cancelable: true }));

function form(ctx: AppContext, options: CapFormOptions): HTMLElement {
  const el = CapForm(ctx, options);
  document.body.replaceChildren(el);
  return el;
}

/** Open the sheet, paste `text`, Analizar, and wait for the answer. */
async function paste(el: HTMLElement, text = GEMINI): Promise<HTMLElement> {
  $(el, '[data-action="paste-text"]').click();
  const sheet = $(document.body, '.paste-sheet');
  const area = $<HTMLTextAreaElement>(sheet, 'textarea');
  area.value = text;
  area.dispatchEvent(new Event('paste'));
  await flush();
  $(sheet, '[data-action="paste-analyse"]').click();
  await settle();
  return sheet;
}

/** Aplicar, then let the form take the sheet's answer. */
async function apply(sheet: HTMLElement): Promise<void> {
  $(sheet, '[data-action="paste-apply"]').click();
  await settle(2);
}

const stored = () =>
  Cap.parse(wireCap(5, { brand: 'Del Rio', variant: 'Cerveza Suave', notes: 'Bought in Guadalajara' }));
const identified: AnalyseResponse = {
  scanId: SCAN_ID,
  outcome: 'identified',
  fields: { brand: 'Del Rio' },
  confidence: { brand: 0.9 },
  aiModel: 'haiku-vision',
  suggestions: [],
};

afterEach(() => document.body.replaceChildren());

describe('Paste text from another AI (CAP-139)', () => {
  it('[T-app-279] the button is in the form in edit, empty and ai-prefilled modes', async () => {
    const { ctx } = await setup();
    const modes: CapFormOptions[] = [
      { mode: 'edit', cap: stored() },
      { mode: 'empty' },
      { mode: 'ai-prefilled', scan: { scanId: SCAN_ID, useAi: true, top: { photo, ref }, response: identified } },
    ];
    for (const options of modes) {
      const el = form(ctx, options);
      expect($(el, '[data-action="paste-text"]').textContent).toBe(t('paste.button'));
    }
  });

  it('[T-app-280] pasting "Del RÃ­o" shows "Del Río" in the textarea, with a live count against the limit', async () => {
    const { ctx } = await setup();
    const el = form(ctx, { mode: 'empty' });
    $(el, '[data-action="paste-text"]').click();
    const sheet = $(document.body, '.paste-sheet');
    const area = $<HTMLTextAreaElement>(sheet, 'textarea');
    expect(area.maxLength).toBe(4000);
    expect($<HTMLButtonElement>(sheet, '[data-action="paste-analyse"]').disabled).toBe(true);
    area.value = 'Cerveza Del RÃ­o';
    area.dispatchEvent(new Event('paste'));
    await flush();
    expect(area.value).toBe('Cerveza Del Río');
    expect($(sheet, '[data-count]').textContent).toBe(t('paste.count', { count: 15, max: 4000 }));
    expect($<HTMLButtonElement>(sheet, '[data-action="paste-analyse"]').disabled).toBe(false);
    // Typed (or edited) text is repaired on input too.
    area.value = 'EspaÃ±a';
    area.dispatchEvent(new Event('input'));
    expect(area.value).toBe('España');
    // Cancel leaves the form as it was.
    $(sheet, '[data-action="paste-cancel"]').click();
    expect(document.querySelector('.paste-sheet')).toBeNull();
  });

  it('[T-app-281] Analizar posts { text, language } with the repaired text and the UI language', async () => {
    const { ctx, calls } = await setup();
    const el = form(ctx, { mode: 'empty' });
    await paste(el);
    const call = calls.find((c) => c.path === '/extract/text');
    expect(call?.method).toBe('POST');
    expect(call?.body).toEqual({ text: REPAIRED, language: language() });
    expect(ExtractTextRequest.safeParse(call?.body).success).toBe(true);
  });

  it('[T-app-282] empty fields are pre-ticked, different ones unticked, equal ones not shown; Aplicar fills only the ticked', async () => {
    const values = { ...EMPTY_VALUES, tags: [], brand: 'Del Rio', variant: 'Cerveza Suave', notes: 'x' };
    const pure = pasteSuggestions(values, ANSWER);
    expect(pure.rows.map((r) => [r.field, r.ticked])).toEqual([
      ['brand', false],
      ['producer', true],
      ['country', true],
      ['type', true],
    ]);
    expect(pure.notes).toEqual({ text: ANSWER.notes, ticked: false });

    const { ctx } = await setup();
    const el = form(ctx, { mode: 'edit', cap: stored() });
    const sheet = await paste(el);
    const tick = (field: string) => $<HTMLInputElement>(sheet, `[data-paste-field="${field}"]`);
    expect(sheet.querySelector('[data-paste-field="variant"]')).toBeNull(); // equal → not shown
    expect(tick('brand').checked).toBe(false);
    expect(tick('producer').checked).toBe(true);
    expect(tick('country').checked).toBe(true);
    // Enums with their labels, country by name, current → suggested.
    const row = (field: string) => $(sheet, `.paste-row[data-field="${field}"]`).textContent;
    expect(row('type')).toContain(t(TYPE_LABEL.beer));
    expect(row('country')).toContain(countryName('ES'));
    expect(row('brand')).toContain(`Del Rio${t('scanDuplicate.arrow')}Del Río`);
    tick('country').checked = false;
    await apply(sheet);
    expect(document.querySelector('.paste-sheet')).toBeNull();
    expect(value(el, 'brand')).toBe('Del Rio'); // unticked: kept
    expect(value(el, 'producer')).toBe('Cervezas Arriaca');
    expect(value(el, 'type')).toBe('beer');
    expect(value(el, 'country')).toBe('');
    expect($(el, '.field[data-field="producer"]').classList.contains('field--pasted')).toBe(true);
    expect($(el, '[data-hint-for="producer"] [data-mark="pasted"]').textContent).toBe(t('form.markPasted'));
    expect($(el, '.field[data-field="brand"]').classList.contains('field--pasted')).toBe(false);
  });

  it('[T-app-283] edit’s PATCH carries source external:pasted only when something pasted is saved; a new cap keeps its source', async () => {
    // Nothing pasted: an ordinary edit, no source.
    const plain = await setup();
    const el1 = form(plain.ctx, { mode: 'edit', cap: stored() });
    type(el1, 'producer', 'Arriaca');
    submit(el1);
    await settle();
    const patch1 = plain.calls.find((c) => c.method === 'PATCH');
    expect(patch1?.body).toEqual({ producer: 'Arriaca', source: 'manual' });

    // A paste applied: the PATCH is authored by it.
    const pasted = await setup();
    const el2 = form(pasted.ctx, { mode: 'edit', cap: stored() });
    const sheet = await paste(el2);
    await apply(sheet);
    submit(el2);
    await settle();
    const patch2 = pasted.calls.find((c) => c.method === 'PATCH');
    expect(patch2?.body).toMatchObject({ producer: 'Cervezas Arriaca', type: 'beer', source: 'external:pasted' });

    // Applied, then typed over: nothing pasted is saved any more.
    const overwritten = await setup(() => ({ ...ANSWER, fields: { producer: 'Cervezas Arriaca' } }));
    const el3 = form(overwritten.ctx, { mode: 'edit', cap: stored() });
    await apply(await paste(el3));
    type(el3, 'producer', 'Arriaca S.L.U.');
    submit(el3);
    await settle();
    expect(overwritten.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      producer: 'Arriaca S.L.U.',
      source: 'manual',
    });

    // A new cap (AI review here) keeps the capture's source: no external:pasted.
    const fresh = await setup();
    const el4 = form(fresh.ctx, {
      mode: 'ai-prefilled',
      scan: { scanId: SCAN_ID, useAi: true, top: { photo, ref }, response: identified },
    });
    await apply(await paste(el4));
    expect(value(el4, 'producer')).toBe('Cervezas Arriaca');
    $(el4, '[data-save="needsReview"]').click();
    await settle();
    const post = fresh.calls.find((c) => c.path === '/caps' && c.method === 'POST');
    expect(post?.body).toMatchObject({ producer: 'Cervezas Arriaca', source: 'bedrock:haiku-vision' });
  });

  it('[T-app-284] a 503 and a 422 show their messages and leave the form unchanged', async () => {
    const problem = (status: number) =>
      new ProblemError({ type: 'about:blank', title: 'x', status } as ConstructorParameters<typeof ProblemError>[0]);
    for (const [error, key] of [
      [problem(503), 'paste.unavailable'],
      [problem(422), 'paste.invalid'],
      [new HttpError(500), 'paste.failed'],
    ] as const) {
      const { ctx } = await setup(() => error);
      const el = form(ctx, { mode: 'edit', cap: stored() });
      const sheet = await paste(el);
      expect($(sheet, '[data-status="paste"]').textContent).toBe(t(key));
      expect($(sheet, '[data-status="paste"]').getAttribute('role')).toBe('alert');
      expect(sheet.querySelector('[data-action="paste-apply"]')).toBeNull();
      expect($<HTMLButtonElement>(sheet, '[data-action="paste-analyse"]').disabled).toBe(false);
      $(sheet, '[data-action="paste-cancel"]').click();
      expect(value(el, 'brand')).toBe('Del Rio');
      expect(value(el, 'producer')).toBe('');
      expect(el.querySelector('.field--pasted')).toBeNull();
    }
  });

  it('[T-app-285] the notes suggestion is appended to the notes, never replacing them', async () => {
    const { ctx, calls } = await setup();
    const el = form(ctx, { mode: 'edit', cap: stored() });
    const sheet = await paste(el);
    const notesTick = $<HTMLInputElement>(sheet, '[data-paste-notes]');
    expect(notesTick.checked).toBe(false); // the cap already has notes
    notesTick.checked = true;
    await apply(sheet);
    const notes = $<HTMLTextAreaElement>(el, '#cap-notes').value;
    expect(notes.startsWith('Bought in Guadalajara\n\nexternal:pasted (')).toBe(true);
    expect(notes.endsWith(ANSWER.notes ?? '')).toBe(true);
    submit(el);
    await settle();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ notes, source: 'external:pasted' });

    // No notes yet: the suggestion is pre-ticked.
    const second = await setup();
    const empty = form(second.ctx, { mode: 'empty' });
    const sheet2 = await paste(empty);
    expect($<HTMLInputElement>(sheet2, '[data-paste-notes]').checked).toBe(true);
  });
});
