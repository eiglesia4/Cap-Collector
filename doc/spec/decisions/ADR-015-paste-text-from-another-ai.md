# ADR-015: Paste another AI's text and let our own guide turn it into fields

- **Status:** Accepted
- **Date:** 2026-11-29

## Context
The owner asks other chat AIs (Gemini, ChatGPT…) about caps and gets free prose back. An example from 2026-11-29:

> Esta chapa corresponde probablemente a la cerveza Del RÃ­o (concretamente la variedad Cerveza Suave - Mexican
> Style). Marca: Cerveza Del RÃ­o · Variedad: Cerveza Suave (Mexican Style) · Elaborador: Cervezas Arriaca S.L.U.
> (Yunquera de Henares, Guadalajara, EspaÃ±a) · Fabricante de la chapa: Pelliconi …

The exchange format (ADR-007) needs the other AI to fill our JSON template. Here the owner only has prose, often with
broken encoding (`RÃ­o` is UTF-8 read as Latin-1). He wants to paste it in **Edit** (and while creating a cap) and
have the fields filled **with our own guide**: our enums, our codes, the brand kept as printed, the country as ISO,
and the description in the UI language.

## Decision
1. **A new route, `POST /extract/text`:** request `ExtractTextRequest { text, language? }`, response
   `ExtractTextResponse { fields, confidence, notes?, aiModel }`. It is authenticated.
   - The API sends the text to the same Bedrock model as `/scans/analyse` (Haiku class), **text only, with no
     image**.
   - The prompt is `extractTextInstructions(language)` from `shared`. It uses the same field rules as
     `exchangeInstructions` and `multiImportInstructions`, plus three rules:
     - read only what the text states;
     - drop hedges like "probablemente";
     - put anything that fits no field in `notes`, e.g. the crown maker, a brewery address or "Mexican Style".
   - The model's answer goes through the same normalisation as an exchange answer (`normaliseResponseFields`), so
     codes and enums are ours.
   - It returns 503 when the model is unavailable, as `/scans/analyse` does.
2. **Limits and privacy:**
   - `text` is 1–4 000 characters, and anything longer is a 422.
   - The text is **never stored or logged**: no Scan item, no history entry. Only a log line with token counts and
     cost, without the text, so the cost stays visible.
   - Cost is about one Haiku call of a few hundred tokens, much less than a vision call.
3. **The client repairs broken encoding** before sending (`repairMojibake` in `shared`). A UTF-8 string that was
   decoded as Latin-1 (`Ã­` → `í`) is fixed with one reversible step. The text is left as it is if the repair
   doesn't produce valid UTF-8.
4. **The app** has "Pegar texto de otra IA" in the cap form, in Edit and in Manual entry/AI review:
   - a sheet with a textarea and **Analizar**;
   - the result is shown as **tickable suggestions per field**, the same pattern as an exchange answer for an
     existing cap (CAP-114);
   - an **empty** field's suggestion is pre-ticked; a field that **already has a different value** is unticked
     (never overwrite without a tick);
   - `notes` are offered as a tickable notes suggestion;
   - Apply fills the form, which the user then saves as usual.
   - **Provenance:** in Edit, the PATCH carries `source = external:pasted` for the history. On a new cap, the source
     stays whatever the capture gave (bedrock or manual).
5. **Nothing changes in data-model.md:** no new item and no new key.

## Consequences
- Any AI's prose becomes our fields in two taps, with our vocabulary. The owner doesn't need the other AI to follow
  a template.
- One more Lambda and route. Under the stack rule (T-api-039 and T-infra-016 check that handlers, `ROUTES` and the
  infra wiring agree), the contract, API and infra stories land together.
- A pasted text can be wrong. That is why every field is a tickable suggestion and nothing is applied silently.
