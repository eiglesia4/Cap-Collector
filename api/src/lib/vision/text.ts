// Text extractor (CAP-137, ADR-015): another AI's prose about a cap → our fields, with our own guide. The sibling of
// the vision adapter behind the same `CAP_VISION` switch: Bedrock (deployed; the same model as /scans/analyse, text
// only, no image), fixtures (api:local, tests) or none (`StubTextExtractor` → 503). The answer is read like an exchange
// answer (`normaliseResponseFields`), so codes and enums are ours. Never logs the text, the prompt or the fields.
import { ConverseCommand, type ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import {
  type ExtractTextRequest,
  type PartialCapFields,
  extractTextInstructions,
  normaliseResponseFields,
} from '@capcollector/shared';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { type Config, getConfig } from '../config.js';
import type { VisionUsage } from './adapter.js';
import { BEDROCK_TIMEOUT_MS, type Sender, createBedrockClient, modelParams } from './bedrock.js';
import { stripFences } from './answer.js';
import { type Price, costUsd, priceFor } from './prices.js';

export type ExtractInput = Pick<ExtractTextRequest, 'text' | 'language'>;

export type ExtractResult =
  /** The model could not be reached (not configured, throttled, down) → 503. */
  | { status: 'unavailable'; reason: string }
  | {
      status: 'ok';
      aiModel: string;
      fields: PartialCapFields;
      confidence: Record<string, number>;
      notes?: string;
      usage?: VisionUsage;
    };

export interface TextExtractor {
  extract(input: ExtractInput): Promise<ExtractResult>;
}

/** Explanation returned (as `notes`) when the model's answer can't be read; never quotes the answer. */
export const UNREADABLE_NOTE = 'The model answer could not be read; no field was extracted.';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The model's text → our fields (ADR-015 §1). Lenient like vision/answer.ts: a Markdown fence is stripped, a missing
 * `confidence` or `notes` is fine. Fields go through `normaliseResponseFields`; its ignored keys and problems are
 * appended to `notes`. Only 0–1 numbers of fields that survived are kept as confidence. An unreadable answer gives no
 * fields and an explanation in `notes` — never an exception.
 */
export function readExtractAnswer(
  text: string,
): Pick<Extract<ExtractResult, { status: 'ok' }>, 'fields' | 'confidence' | 'notes'> {
  let json: unknown;
  try {
    json = JSON.parse(stripFences(text));
  } catch {
    return { fields: {}, confidence: {}, notes: UNREADABLE_NOTE };
  }
  if (!isObject(json)) return { fields: {}, confidence: {}, notes: UNREADABLE_NOTE };
  // A model may answer the fields bare instead of `{ fields: {...} }`.
  const { confidence: _c, notes: _n, ...bare } = json;
  const rawFields = isObject(json.fields) ? json.fields : 'fields' in json ? {} : bare;
  const { fields, ignored, problems } = normaliseResponseFields(rawFields);
  const confidence = Object.fromEntries(
    Object.entries(isObject(json.confidence) ? json.confidence : {}).filter(
      (e): e is [string, number] =>
        e[0] in fields && typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0 && e[1] <= 1,
    ),
  );
  const parts = [
    ...(typeof json.notes === 'string' && json.notes.trim() ? [json.notes.trim()] : []),
    ...(ignored.length ? [`Ignored: ${ignored.join(', ')}`] : []),
    ...(problems.length ? [`Not understood: ${problems.join('; ')}`] : []),
  ];
  // ExtractTextResponse.notes is at most 2000 characters.
  const notes = parts.join('\n').slice(0, 2000);
  return { fields, confidence, ...(notes ? { notes } : {}) };
}

/** `CAP_VISION=off`: no model → 503. */
export class StubTextExtractor implements TextExtractor {
  async extract(): Promise<ExtractResult> {
    return { status: 'unavailable', reason: 'no model configured' };
  }
}

export const FAKE_TEXT_FIXTURES_DIR = fileURLToPath(new URL('../../../test/fixtures/extract/', import.meta.url));
export const FAKE_TEXT_MODEL_ID = 'fake';

/**
 * `CAP_VISION=fake` (api:local, tests): answers from api/test/fixtures/extract/*.json through the same reader as
 * Bedrock. The fixture is chosen by a stable hash of the text (same text → same answer). Never in a deployed Lambda.
 */
export class FakeTextExtractor implements TextExtractor {
  private readonly answers: string[];
  /** Language of each call, in order (tests only). */
  readonly languages: (ExtractInput['language'] | undefined)[] = [];

  constructor(dir: string = FAKE_TEXT_FIXTURES_DIR) {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    if (files.length === 0) throw new Error(`no extract fixtures in ${dir}`);
    this.answers = files.map((f) => readFileSync(`${dir}${f}`, 'utf8'));
  }

  async extract(input: ExtractInput): Promise<ExtractResult> {
    this.languages.push(input.language);
    let h = 0;
    for (const ch of input.text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { status: 'ok', aiModel: FAKE_TEXT_MODEL_ID, ...readExtractAnswer(this.answers[h % this.answers.length]!) };
  }
}

export interface BedrockTextOptions {
  bedrock: Sender<ConverseCommand, ConverseCommandOutput>;
  modelId: string;
  price?: Price;
  timeoutMs?: number;
}

/**
 * Bedrock, text only: system = `extractTextInstructions(language)`, one user message = the pasted text. Same model
 * and inference settings as the vision adapter (`modelParams`: temperature 0 or thinking off, 600 max tokens). One
 * call, no retry: an unreadable answer is a 200 with empty fields (ADR-015, CAP-137).
 */
export class BedrockTextExtractor implements TextExtractor {
  constructor(private readonly opts: BedrockTextOptions) {}

  async extract(input: ExtractInput): Promise<ExtractResult> {
    const command = new ConverseCommand({
      modelId: this.opts.modelId,
      system: [{ text: extractTextInstructions(input.language ?? 'en') }],
      messages: [{ role: 'user', content: [{ text: input.text }] }],
      ...modelParams(this.opts.modelId),
    });
    let out: ConverseCommandOutput;
    try {
      out = await this.opts.bedrock.send(command, {
        abortSignal: AbortSignal.timeout(this.opts.timeoutMs ?? BEDROCK_TIMEOUT_MS),
      });
    } catch (e) {
      // Reason only (error name): never the text.
      return { status: 'unavailable', reason: `bedrock ${e instanceof Error ? e.name : 'Error'}` };
    }
    const answer = (out.output?.message?.content ?? [])
      .flatMap((b) => (typeof b.text === 'string' ? [b.text] : []))
      .join('')
      .trim();
    const inputTokens = out.usage?.inputTokens ?? 0;
    const outputTokens = out.usage?.outputTokens ?? 0;
    const cost = costUsd(priceFor(this.opts.modelId, this.opts.price), inputTokens, outputTokens);
    return {
      status: 'ok',
      aiModel: this.opts.modelId,
      ...readExtractAnswer(answer),
      usage: { inputTokens, outputTokens, ...(cost === undefined ? {} : { costEstimateUsd: cost }) },
    };
  }
}

/** The extractor `CAP_VISION` selects, with the same model settings as the vision adapter (CAP-39). */
export function createTextExtractor(config: Config = getConfig()): TextExtractor {
  if (config.vision === 'off') return new StubTextExtractor();
  if (config.vision === 'fake') return new FakeTextExtractor();
  if (!config.bedrockModelId) {
    throw new Error('Invalid API configuration: CAP_BEDROCK_MODEL_ID is required when CAP_VISION=bedrock');
  }
  return new BedrockTextExtractor({
    bedrock: createBedrockClient(),
    modelId: config.bedrockModelId,
    ...(config.bedrockPrice ? { price: config.bedrockPrice } : {}),
  });
}

let extractor: TextExtractor | undefined;

/** The extractor of this Lambda (memoised per cold start). */
export function getTextExtractor(): TextExtractor {
  extractor ??= createTextExtractor();
  return extractor;
}

/** Test seam: inject an extractor, or `undefined` to go back to the default. */
export function setTextExtractor(next: TextExtractor | undefined): void {
  extractor = next;
}
