// POST /extract/text (CAP-137, ADR-015): another AI's prose → our fields with our own guide. Fake extractor and a mock
// Bedrock sender: no network. Covers Edu's Gemini example, normalisation into notes, request limits, 503, the Bedrock
// request (text only), the log line without text or fields, and that nothing is stored.
import type { ConverseCommand, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import {
  EXTRACT_TEXT_MAX,
  ExtractTextResponse,
  Problem,
  extractTextInstructions,
  repairMojibake,
} from '@capcollector/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handler as extractH } from '../src/handlers/extract-text.js';
import { loadConfig } from '../src/lib/config.js';
import { setRepositories } from '../src/lib/repo/index.js';
import { createMemoryRepositories } from '../src/lib/repo/memory.js';
import type { Repositories } from '../src/lib/repo/types.js';
import {
  BedrockTextExtractor,
  FakeTextExtractor,
  StubTextExtractor,
  type TextExtractor,
  UNREADABLE_NOTE,
  createTextExtractor,
  readExtractAnswer,
  setTextExtractor,
} from '../src/lib/vision/text.js';
import { useAwsTestEnv } from './support/aws-env.js';
import { apiEvent } from './support/fixtures.js';

/** Edu's Gemini answer (2026-11-29) as pasted: mixed — "Ã­"/"Ã±" mis-decoded next to an intact "·" (ADR-015 example). */
const GEMINI =
  'Esta chapa corresponde probablemente a la cerveza Del RÃ­o (concretamente la variedad Cerveza Suave - Mexican ' +
  'Style). Marca: Cerveza Del RÃ­o · Variedad: Cerveza Suave (Mexican Style) · Elaborador: Cervezas Arriaca S.L.U. ' +
  '(Yunquera de Henares, Guadalajara, EspaÃ±a) · Fabricante de la chapa: Pelliconi';
const MODEL = 'eu.anthropic.claude-haiku-5-5';

let repos: Repositories;
useAwsTestEnv();
beforeEach(() => {
  repos = createMemoryRepositories();
  setRepositories(repos);
});
afterEach(() => {
  setRepositories(undefined);
  setTextExtractor(undefined);
  vi.restoreAllMocks();
});

const call = (body: unknown, uid = 'apple-sub-1') =>
  extractH(apiEvent({ uid, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const json = <T>(res: { body?: string | undefined }) => JSON.parse(res.body ?? 'null') as T;

/** A mock Converse client answering `text` (or throwing `error`); records the commands. */
function mockBedrock(text: string | Error, usage = { inputTokens: 420, outputTokens: 180 }) {
  const calls: ConverseCommand[] = [];
  const bedrock = {
    send: async (command: ConverseCommand) => {
      calls.push(command);
      if (text instanceof Error) throw text;
      return {
        output: { message: { role: 'assistant', content: [{ text }] } },
        usage: { ...usage, totalTokens: usage.inputTokens + usage.outputTokens },
      } as unknown as ConverseCommandOutput;
    },
  };
  return { bedrock, calls };
}

describe('POST /extract/text', () => {
  it("[T-api-115] Edu's Gemini text (repaired) → Cerveza Del Río / Cerveza Suave / Arriaca / ES / beer, notes mention Pelliconi; the language reaches the extractor", async () => {
    const fake = new FakeTextExtractor();
    setTextExtractor(fake);
    const text = repairMojibake(GEMINI);
    expect(text).toContain('Del Río');

    const res = await call({ text, language: 'es' });
    expect(res.statusCode).toBe(200);
    const out = ExtractTextResponse.parse(json(res));
    expect(out.fields).toMatchObject({
      brand: 'Cerveza Del Río',
      producer: 'Cervezas Arriaca S.L.U.',
      country: 'ES',
      type: 'beer',
    });
    expect(out.fields.variant).toMatch(/^Cerveza Suave/);
    expect(out.notes).toContain('Pelliconi');
    expect(out.aiModel).toBe('fake');
    // Only valid 0–1 numbers for fields that were filled (material: null is dropped).
    expect(out.confidence).toEqual({ brand: 0.8, variant: 0.7, producer: 0.85, country: 0.9, type: 0.8 });
    expect(fake.languages).toEqual(['es']);
  });

  it('[T-api-116] the answer is normalised like an exchange answer: country name → ISO, unknown enum and unknown key → notes, fences and bare fields accepted, unreadable → empty fields + note', () => {
    const a = readExtractAnswer(
      JSON.stringify({
        fields: { brand: 'Mahou', country: 'España', type: 'cerveza artesana', colour: 'red', year: 'circa 1990' },
        confidence: { brand: 0.9, country: 2, type: 0.5, colour: 0.4, year: 'high' },
        notes: 'Crown by Pelliconi.',
      }),
    );
    expect(a.fields).toEqual({ brand: 'Mahou', country: 'ES', year: 1990 });
    expect(a.confidence).toEqual({ brand: 0.9 }); // out of range, dropped fields and non-numbers removed
    expect(a.notes).toContain('Crown by Pelliconi.');
    expect(a.notes).toContain('Ignored: colour');
    expect(a.notes).toMatch(/Not understood: .*type: cerveza artesana/);

    // A Markdown fence and a bare fields object (no `fields` wrapper) are both read.
    expect(readExtractAnswer('```json\n{"brand":"Alhambra","country":"es","confidence":{"brand":0.7}}\n```')).toEqual({
      fields: { brand: 'Alhambra', country: 'ES' },
      confidence: { brand: 0.7 },
    });
    for (const bad of ['not json at all', '[1,2]', '"text"', 'null']) {
      expect(readExtractAnswer(bad)).toEqual({ fields: {}, confidence: {}, notes: UNREADABLE_NOTE });
    }
    // Notes never exceed the contract's 2000 characters.
    expect(readExtractAnswer(JSON.stringify({ fields: {}, notes: 'x'.repeat(3000) })).notes).toHaveLength(2000);
  });

  it('[T-api-117] unreadable model output → 200 with empty fields and a note; a bad request (empty, over 4000 chars, extra key) → 422; no auth → 401', async () => {
    setTextExtractor(
      new BedrockTextExtractor({ bedrock: mockBedrock('Sorry, I cannot help.').bedrock, modelId: MODEL }),
    );
    const res = await call({ text: repairMojibake(GEMINI) });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({ fields: {}, confidence: {}, notes: UNREADABLE_NOTE, aiModel: MODEL });

    for (const body of [
      { text: '' },
      { text: '   ' },
      { text: 'x'.repeat(EXTRACT_TEXT_MAX + 1) },
      { text: 'ok', extra: 1 },
      { text: 'ok', language: 'fr' },
      {},
    ]) {
      const r = await call(body);
      expect(r.statusCode, JSON.stringify(body).slice(0, 40)).toBe(422);
    }
    expect((await call({ text: 'x'.repeat(EXTRACT_TEXT_MAX) })).statusCode).toBe(200);
    expect((await extractH(apiEvent({ body: JSON.stringify({ text: 'ok' }) }))).statusCode).toBe(401);
  });

  it('[T-api-118] model unavailable (stub, throttled, timeout) → 503 Problem; Bedrock gets the text only with extractTextInstructions(language) and the vision model settings', async () => {
    setTextExtractor(new StubTextExtractor());
    const off = await call({ text: 'Mahou Clásica' });
    expect(off.statusCode).toBe(503);
    expect(Problem.parse(json(off))).toMatchObject({ status: 503, title: 'Service unavailable' });

    const throttled = Object.assign(new Error('slow down'), { name: 'ThrottlingException' });
    setTextExtractor(new BedrockTextExtractor({ bedrock: mockBedrock(throttled).bedrock, modelId: MODEL }));
    expect((await call({ text: 'Mahou Clásica' })).statusCode).toBe(503);

    const answer = JSON.stringify({ fields: { brand: 'Mahou', variant: 'Clásica' }, confidence: { brand: 0.9 } });
    const { bedrock, calls } = mockBedrock(answer);
    setTextExtractor(new BedrockTextExtractor({ bedrock, modelId: MODEL, price: { inPer1k: 0.001, outPer1k: 0.005 } }));
    const ok = await call({ text: 'Mahou Clásica, una lager', language: 'es' });
    expect(ok.statusCode).toBe(200);
    expect(json(ok)).toEqual({
      fields: { brand: 'Mahou', variant: 'Clásica' },
      confidence: { brand: 0.9 },
      aiModel: MODEL,
    });
    const input = calls[0]!.input;
    expect(input.modelId).toBe(MODEL);
    expect(input.system).toEqual([{ text: extractTextInstructions('es') }]);
    expect(input.messages).toEqual([{ role: 'user', content: [{ text: 'Mahou Clásica, una lager' }] }]);
    expect(input.inferenceConfig).toMatchObject({ maxTokens: 600 }); // a few hundred tokens, as /scans/analyse
    expect(JSON.stringify(input)).not.toContain('image');

    // CAP_VISION picks the extractor, like the vision adapter.
    const ENV = { CAP_TABLE_NAME: 'cap-dev-table', CAP_IMAGES_BUCKET: 'bucket', CAP_STAGE: 'dev' };
    expect(createTextExtractor(loadConfig({ ...ENV, CAP_VISION: 'off' }))).toBeInstanceOf(StubTextExtractor);
    expect(createTextExtractor(loadConfig({ ...ENV, CAP_VISION: 'fake' }))).toBeInstanceOf(FakeTextExtractor);
    expect(() => createTextExtractor(loadConfig(ENV))).toThrow(/CAP_BEDROCK_MODEL_ID is required/);
    expect(createTextExtractor(loadConfig({ ...ENV, CAP_BEDROCK_MODEL_ID: MODEL }))).toBeInstanceOf(
      BedrockTextExtractor,
    );
    expect(() => new FakeTextExtractor('/nonexistent-dir-with-no-fixtures/')).toThrow();
  });

  it('[T-api-119] logs: one extract.text line with tokens and cost; never the text or a field value', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    const answer = JSON.stringify({
      fields: { brand: 'SecretBrand', producer: 'Hidden Producer SL', country: 'Atlantis' },
      notes: 'private note',
    });
    setTextExtractor(
      new BedrockTextExtractor({
        bedrock: mockBedrock(answer).bedrock,
        modelId: MODEL,
        price: { inPer1k: 0.001, outPer1k: 0.005 },
      }),
    );
    const text = 'My secret pasted prose about SecretBrand';
    expect((await call({ text })).statusCode).toBe(200);
    setTextExtractor(new BedrockTextExtractor({ bedrock: mockBedrock(new Error('boom')).bedrock, modelId: MODEL }));
    expect((await call({ text })).statusCode).toBe(503);

    const all = lines.join('\n');
    const line = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.msg === 'extract.text');
    expect(line).toEqual({ msg: 'extract.text', inputTokens: 420, outputTokens: 180, costEstimateUsd: 0.00132 });
    for (const v of [text, 'SecretBrand', 'Hidden Producer', 'Atlantis', 'private note', 'secret pasted']) {
      expect(all).not.toContain(v);
    }
  });

  it('[T-api-120] nothing is stored: no Scan, no cap, no history, whatever the outcome', async () => {
    const before = JSON.stringify(repos);
    const tracked: TextExtractor = { extract: vi.fn(new FakeTextExtractor().extract.bind(new FakeTextExtractor())) };
    setTextExtractor(tracked);
    expect((await call({ text: repairMojibake(GEMINI) })).statusCode).toBe(200);
    setTextExtractor(new StubTextExtractor());
    expect((await call({ text: 'x' })).statusCode).toBe(503);
    expect((await repos.scans.list('apple-sub-1', { limit: 200 })).items).toEqual([]);
    expect(await repos.caps.listAll('apple-sub-1', { includeDeleted: true })).toEqual([]);
    expect(JSON.stringify(repos)).toBe(before);
    expect(tracked.extract).toHaveBeenCalledTimes(1);
  });
});
