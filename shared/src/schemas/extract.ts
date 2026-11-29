// v0.9 (CAP-136, ADR-015): free text from another AI → our cap fields. `POST /extract/text` request/response, the prompt
// the API gives the model, and the client-side mojibake repair. Owned by the architect.
import { z } from 'zod';

import { CapFields } from './cap.js';
import { Confidence, UiLanguage } from './enums.js';

/** ADR-015 §2: what one paste may hold. */
export const EXTRACT_TEXT_MAX = 4000;

export const ExtractTextRequest = z
  .object({
    /** The pasted prose, already through `repairMojibake` on the client. Never stored or logged. */
    text: z.string().trim().min(1).max(EXTRACT_TEXT_MAX),
    /** UI language for `description` (absent → English), as in `AnalyseRequest.language`. */
    language: UiLanguage.optional(),
  })
  .strict();
export type ExtractTextRequest = z.infer<typeof ExtractTextRequest>;

export const ExtractTextResponse = z.object({
  /** Our fields, normalised like an exchange answer (`normaliseResponseFields`): codes, ISO country, enums. */
  fields: CapFields.partial(),
  /** 0–1 per field the model filled. */
  confidence: z.record(z.string(), Confidence).default({}),
  /** What fits no field (crown maker, address, style…) plus ignored keys/values, for a tickable notes suggestion. */
  notes: z.string().max(2000).optional(),
  aiModel: z.string(),
});
export type ExtractTextResponse = z.infer<typeof ExtractTextResponse>;

const LANGUAGE_NAME: Record<UiLanguage, string> = { es: 'Spanish', en: 'English' };

/** ADR-015 §1: the prompt for turning another AI's prose into our `fields` (text only, no image). */
export function extractTextInstructions(language: UiLanguage = 'en'): string {
  return (
    'Below is a text written by someone (often another AI) about ONE bottle cap. Extract our fields from it. Use only ' +
    'what the text states; ignore hedges such as "probably" but lower the confidence. Return ONLY a JSON object ' +
    '{ "fields": {...}, "confidence": {...}, "notes": string|null } where fields has: brand, variant, producer, ' +
    'country (ISO 3166-1 alpha-2), type (beer|soft drink|water|cider|wine|other), material (steel|aluminium|plastic), ' +
    'closure (pry-off|twist-off), year (integer), description, textOnCap. Keep brand, variant and textOnCap exactly ' +
    'as the text gives them and producer as the company names itself; never translate them. Infer `type` from the ' +
    'brand or producer (a brewery → beer, a cider maker → cider, a winery → wine). Leave out any field the text gives ' +
    'no basis for; never invent a year. Write `description` (one or two sentences about the cap) in ' +
    `${LANGUAGE_NAME[language]}. Put everything useful that fits no field (crown manufacturer, address, style, ` +
    'remarks) in `notes`, in the same language. Give a confidence 0–1 for every field you fill.'
  );
}

/**
 * ADR-015 §3: undo the commonest copy-paste damage — UTF-8 bytes decoded as Latin-1/Windows-1252 ("RÃ­o" → "Río",
 * "EspaÃ±a" → "España"). One reversible step: only applied when the text shows the telltale "Ã"/"Â" sequences and the
 * re-decoded result is valid UTF-8; otherwise the text is returned unchanged.
 */
export function repairMojibake(text: string): string {
  if (!/[ÃÂ][\u0080-ÿ]/.test(text)) return text;
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const cp1252 = CP1252_REVERSE.get(code);
    if (code <= 0xff) bytes.push(code);
    else if (cp1252 !== undefined) bytes.push(cp1252);
    else return text; // a character Latin-1 could not have produced: not mojibake
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return text;
  }
}

/** Windows-1252 characters in 0x80–0x9F, mapped back to their byte (the browser decodes "Latin-1" as 1252). */
const CP1252_REVERSE = new Map<number, number>([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);
