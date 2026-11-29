// POST /extract/text service (CAP-137, ADR-015): another AI's prose → our fields. Nothing is stored (no Scan, no
// history) and the text and fields never reach the logs: one line with the token counts and cost keeps the spend
// visible (ADR-015 §2).
import { type ExtractTextRequest, ExtractTextResponse } from '@capcollector/shared';

import { ServiceUnavailable } from './errors.js';
import type { TextExtractor } from './vision/text.js';

export async function extractText(extractor: TextExtractor, req: ExtractTextRequest): Promise<ExtractTextResponse> {
  const result = await extractor.extract({ text: req.text, ...(req.language ? { language: req.language } : {}) });
  if (result.status === 'unavailable') {
    console.warn(JSON.stringify({ level: 'warn', msg: 'extract.text.unavailable', reason: result.reason }));
    throw new ServiceUnavailable('AI extraction is unavailable; fill the fields by hand');
  }
  console.info(
    JSON.stringify({
      msg: 'extract.text',
      inputTokens: result.usage?.inputTokens ?? 0,
      outputTokens: result.usage?.outputTokens ?? 0,
      ...(result.usage?.costEstimateUsd === undefined ? {} : { costEstimateUsd: result.usage.costEstimateUsd }),
    }),
  );
  return ExtractTextResponse.parse({
    fields: result.fields,
    confidence: result.confidence,
    ...(result.notes ? { notes: result.notes } : {}),
    aiModel: result.aiModel,
  });
}
