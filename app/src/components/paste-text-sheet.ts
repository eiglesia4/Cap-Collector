// "Pegar texto de otra IA" sheet (ADR-015 §3–§4, CAP-139; SCREENS.md § Paste from another AI): a textarea with a live
// count up to `EXTRACT_TEXT_MAX`, whose text goes through `repairMojibake` on paste and input (the visible text is the
// repaired one); Analizar → `POST /extract/text { text, language }` with a spinner; the answer as tickable suggestions
// (capture/paste.ts: current → suggested, empty fields pre-ticked, notes as "add to notes"); Aplicar resolves with the
// ticked ones and the form fills them. 503 / 422 / other failures show a message and resolve nothing: the form is
// untouched. Cancel or a tap on the backdrop resolves null.
import { EXTRACT_TEXT_MAX, ExtractTextResponse, repairMojibake } from '@capcollector/shared';

import { HttpError, ProblemError } from '../api/errors.js';
import { pasteSuggestions, type PasteRow } from '../capture/paste.js';
import type { AiField } from '../capture/review.js';
import type { FormValues } from '../cap/form-model.js';
import type { AppContext } from '../context.js';
import { language, t, type MessageKey } from '../i18n/i18n.js';
import { h } from '../ui/dom.js';

export interface PasteApplied {
  /** The ticked fields' values, as the form holds them. */
  readonly fields: Partial<Record<AiField, string>>;
  /** The answer's notes, when "add to notes" was ticked (the form appends them). */
  readonly notes?: string;
}

export interface PasteSheetOptions {
  /** The form's values when the sheet opens: what the suggestions compare against. */
  readonly values: Readonly<FormValues>;
  /** A field's label and how a value is shown (enum labels, country name), as in the form. */
  readonly label: (field: AiField) => string;
  readonly display: (field: AiField, value: string) => string;
}

/** Why an analysis failed, by HTTP status (ADR-015 §1–§2). */
function failure(error: unknown): MessageKey {
  const status = error instanceof ProblemError || error instanceof HttpError ? error.status : 0;
  if (status === 503) return 'paste.unavailable';
  if (status === 422) return 'paste.invalid';
  return 'paste.failed';
}

export function PasteTextSheet(
  ctx: AppContext,
  host: HTMLElement,
  options: PasteSheetOptions,
): Promise<PasteApplied | null> {
  return new Promise((resolve) => {
    const close = (answer: PasteApplied | null) => {
      backdrop.remove();
      resolve(answer);
    };

    const area = h('textarea', {
      class: 'input paste-text',
      attrs: { rows: '8', maxlength: String(EXTRACT_TEXT_MAX), 'aria-label': t('paste.textLabel') },
    });
    const count = h('p', { class: 'muted paste-count', attrs: { 'data-count': '' } });
    const status = h('p', { class: 'muted', attrs: { role: 'status', 'data-status': 'paste' } });
    status.hidden = true;
    const results = h('div', { class: 'paste-results' });
    let busy = false;

    const say = (key: MessageKey | null, role: 'status' | 'alert' = 'status') => {
      status.textContent = key === null ? '' : t(key);
      status.hidden = key === null;
      status.setAttribute('role', role);
    };
    const update = () => {
      const repaired = repairMojibake(area.value);
      if (repaired !== area.value) area.value = repaired;
      count.textContent = t('paste.count', { count: area.value.length, max: EXTRACT_TEXT_MAX });
      analyse.disabled = busy || area.value.trim() === '';
    };
    // A paste lands in the textarea first; `input` follows it, so both run the repair on the visible text.
    area.addEventListener('input', update);
    area.addEventListener('paste', () => queueMicrotask(update));

    const analyse = h(
      'button',
      { class: 'button', attrs: { type: 'button', 'data-action': 'paste-analyse' }, on: { click: () => void run() } },
      t('paste.analyse'),
    );

    async function run(): Promise<void> {
      const text = area.value.trim();
      if (busy || text === '') return;
      busy = true;
      analyse.setAttribute('aria-busy', 'true');
      analyse.textContent = t('paste.analysing');
      say(null);
      results.replaceChildren();
      update();
      try {
        const answer = await ctx.api.request('/extract/text', {
          method: 'POST',
          body: { text, language: language() },
          schema: ExtractTextResponse,
        });
        showResults(answer);
      } catch (error) {
        say(failure(error), 'alert');
      } finally {
        busy = false;
        analyse.removeAttribute('aria-busy');
        analyse.textContent = t('paste.analyse');
        update();
      }
    }

    function showResults(answer: ExtractTextResponse): void {
      const { rows, notes } = pasteSuggestions(options.values, answer);
      if (rows.length === 0 && !notes) {
        say('paste.nothing');
        return;
      }
      const ticks = new Map<AiField, HTMLInputElement>();
      const row = (r: PasteRow) => {
        const tick = h('input', { attrs: { type: 'checkbox', 'data-paste-field': r.field } });
        tick.checked = r.ticked;
        ticks.set(r.field, tick);
        return h(
          'li',
          { class: 'paste-row', attrs: { 'data-field': r.field } },
          h(
            'label',
            { class: 'check' },
            tick,
            h('span', { class: 'paste-label' }, options.label(r.field)),
            h(
              'span',
              { class: 'paste-change' },
              h(
                'span',
                { class: 'paste-current muted' },
                r.current === '' ? t('form.none') : options.display(r.field, r.current),
              ),
              t('scanDuplicate.arrow'),
              h('span', { class: 'paste-suggested' }, options.display(r.field, r.suggested)),
            ),
          ),
        );
      };
      const notesTick = h('input', { attrs: { type: 'checkbox', 'data-paste-notes': '' } });
      notesTick.checked = notes?.ticked ?? false;
      const apply = h(
        'button',
        {
          class: 'button',
          attrs: { type: 'button', 'data-action': 'paste-apply' },
          on: {
            click: () => {
              const fields: Partial<Record<AiField, string>> = {};
              for (const r of rows) if (ticks.get(r.field)?.checked) fields[r.field] = r.suggested;
              close({ fields, ...(notes && notesTick.checked ? { notes: notes.text } : {}) });
            },
          },
        },
        t('paste.apply'),
      );
      results.replaceChildren(
        h('ul', { class: 'paste-rows' }, ...rows.map(row)),
        notes
          ? h(
              'div',
              { class: 'paste-notes', attrs: { 'data-paste-notes-box': '' } },
              h('p', { class: 'ai-notes__text' }, notes.text),
              h('label', { class: 'check' }, notesTick, t('form.aiNotesAdd')),
            )
          : '',
        apply,
      );
    }

    const backdrop = h(
      'div',
      { class: 'sheet-backdrop', on: { click: (e) => e.target === backdrop && close(null) } },
      h(
        'div',
        { class: 'sheet paste-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('paste.title') } },
        h('h2', { class: 'paste-title' }, t('paste.title')),
        h('p', { class: 'muted' }, t('paste.hint')),
        area,
        count,
        analyse,
        status,
        results,
        h(
          'button',
          {
            class: 'button button--secondary',
            attrs: { type: 'button', 'data-action': 'paste-cancel' },
            on: { click: () => close(null) },
          },
          t('common.cancel'),
        ),
      ),
    );
    update();
    host.append(backdrop);
    area.focus();
  });
}
