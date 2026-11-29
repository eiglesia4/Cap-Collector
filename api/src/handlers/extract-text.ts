// POST /extract/text — another AI's prose → our cap fields, text only, with our own guide (ADR-015, openapi.yaml
// /extract/text, CAP-137). Stores nothing; never logs the text.
import { ExtractTextRequest } from '@capcollector/shared';

import { extractText } from '../lib/extract.js';
import { defineHandler, ok } from '../lib/http.js';
import { getTextExtractor } from '../lib/vision/text.js';

export const handler = defineHandler({ auth: true, body: ExtractTextRequest }, async (req) =>
  ok(await extractText(getTextExtractor(), req.body)),
);
