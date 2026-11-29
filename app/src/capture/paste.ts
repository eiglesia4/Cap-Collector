// "Pegar texto de otra IA" (ADR-015 §4, CAP-139; SCREENS.md § Paste from another AI): the tickable suggestions an
// `ExtractTextResponse` gives a form — one per field the answer fills that differs from the form, pre-ticked only when
// the form's value is empty (nothing overwritten without a tick, ADR-003) — and the notes suggestion, unticked when
// the form already has notes. `textOnCap` has no form input (as in AI review), so it is not offered.
import type { ExtractTextResponse } from '@capcollector/shared';

import { valuesFromFields, type FormValues } from '../cap/form-model.js';
import { AI_FIELDS, type AiField } from './review.js';

/** The author of what a paste puts in a stored cap (ADR-015 §4: `source = external:pasted`). */
export const PASTED_SOURCE = 'external:pasted';

export interface PasteRow {
  readonly field: AiField;
  /** The form's value now ('' = empty). */
  readonly current: string;
  /** The answer's value, as the form holds it. */
  readonly suggested: string;
  /** Pre-ticked: the form's value is empty. */
  readonly ticked: boolean;
}

export interface PasteSuggestions {
  readonly rows: readonly PasteRow[];
  /** The answer's notes, offered as "add to notes"; unticked when the form already has notes. */
  readonly notes?: { readonly text: string; readonly ticked: boolean };
}

export function pasteSuggestions(values: Readonly<FormValues>, answer: ExtractTextResponse): PasteSuggestions {
  const suggested = valuesFromFields(answer.fields);
  const rows: PasteRow[] = [];
  for (const field of AI_FIELDS) {
    const value = suggested[field].trim();
    const current = values[field].trim();
    if (value === '' || value === current) continue;
    rows.push({ field, current, suggested: value, ticked: current === '' });
  }
  const notes = answer.notes?.trim();
  return { rows, ...(notes ? { notes: { text: notes, ticked: values.notes.trim() === '' } } : {}) };
}
