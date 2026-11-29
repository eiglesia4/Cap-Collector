# Exchange with external AI (download / upload area)

**Status:** Agreed (2026-10-18) — see ADR-007

## Purpose
Let the owner use any AI (ChatGPT, Claude.ai, Gemini, a local model…) by hand: download a
request bundle (photo + JSON), paste both into the external AI, upload the photo + the JSON it
returns. Zero Bedrock cost, works when the built-in AI fails or is switched off, and gives a
second opinion for `needsReview` caps.

## Flow
1. **Download request** — from the Exchange screen, from a scan outcome (Review/Manual: "Export for
   external AI") or from Cap detail (⋯ → "Ask external AI"). Scope: this scan/cap · all `needsReview` ·
   pick caps. Produces `cap-<capId|scanId>-request.zip` with `top.webp`, `underside.webp` (if any)
   and `request.json`. On iPhone it goes to the share sheet / Files; on Mac it is a download.
   "Copy prompt" and "Copy JSON" shortcuts for chat UIs that take pasted text + an image.
2. **External AI** — the user pastes `request.json` (its `instructions` tell the model to return
   only the `response` object) and attaches the photo(s).
3. **Upload answer** — drop zone (Mac) / file picker (iPhone). Accepts the zip back, or loose files
   (`*.json` + images). Validation:
   - JSON parses and `format == "capcollector.exchange"`, `version` supported.
   - `requestId` matches a pending request; else offer to attach it to a cap chosen manually.
   - Photo dHash matches the request's photo (tolerance as ADR-004); mismatch → warning, not a block.
   - Unknown fields are not dropped silently: appended to `notes` and listed as "ignored".
   - Enum values normalised (country name → ISO code, "aluminum" → aluminium, etc.).
4. **Review** — the validated answer enters the normal three-outcome review (ADR-003) with
   `source = external:<provider>`; the dHash/brand duplicate checks still run. Nothing is saved
   without the review.

## request.json
```json
{
  "format": "capcollector.exchange",
  "version": 1,
  "kind": "request",
  "requestId": "01J9…",
  "createdAt": "2026-10-18T10:14:00Z",
  "photos": [{ "file": "top.webp", "side": "top", "dhash": "a3f0…" }],
  "instructions": "<exchangeInstructions(language) from shared: best guesses with low confidence instead of null, type inferred from the producer, never a guessed year, description in the user's language (v0.4)>",
  "schema": {
    "brand": "string", "variant": "string|null", "producer": "string|null",
    "country": "ISO 3166-1 alpha-2|null", "type": "beer|soft drink|water|cider|wine|other",
    "material": "steel|aluminium|plastic|null", "closure": "pry-off|twist-off|null",
    "year": "integer|null", "description": "string", "textOnCap": "string|null"
  },
  "known": { "brand": "Asahi", "country": "JP" },
  "response": {
    "provider": null, "model": null,
    "fields": { "brand": null, "variant": null, "producer": null, "country": null, "type": null,
                "material": null, "closure": null, "year": null, "description": null, "textOnCap": null },
    "confidence": { "brand": null, "variant": null, "year": null },
    "notes": null
  }
}
```
`known` carries what the record already has so the model confirms or corrects instead of guessing.
The upload accepts either the whole document with `response` filled or the bare `response` object.

## Pending requests
Each download creates a `Scan`-like item `EXCHANGE#<requestId>` (status `waiting | answered |
reviewed | expired`) so the screen can list what is still out. Expire after 30 days.

## Batch
A multi-cap request zips one folder per cap plus `requests.json` (array). The answer may come
back as one JSON array or one file per cap; each item is matched by `requestId`.

## Multi-import (ADR-012, 2026-11-28)
One tray photo goes to an external AI, which returns a zip of cut-out caps. Each cap is saved at once as `needsReview`.
It is not tied to a pending request: no `EXCHANGE#` item and no `requestId`.

**Ask** (Import → "Varias chapas"):
- **The prompt:** `multiImportInstructions(language)` from `shared`. It has the field rules of `exchangeInstructions`,
  plus:
  - one cap per image, square and centred, with about **2 mm (≈ 7 % of the diameter)** of transparent margin around
    the rim;
  - no background and no shadow;
  - PNG or WebP, at least 400 px across, never upscaled.
- **The template:** `MULTI_IMPORT_TEMPLATE`, the bare `response` object with every value null. It has no `known` and
  no `requestId`.
- **The photo:** the owner attaches one tray photo, with the same guidance as batch mode (ADR-009).

**Answer zip:**
```
<anything>.zip
├── Grimbergen_Double-Ambree.png     # <brand>_<variant>, spaces → "-", ASCII only; "Unknown" without a brand;
├── Grimbergen_Double-Ambree.json    #   no "_<variant>" without a variant; "-2", "-3" … on a name clash
├── La-Cibeles.png
├── La-Cibeles.json
└── …
```
- **Pairing:** a pair is an image (`.png`, `.webp`, `.jpg`, `.jpeg`) and a `.json` with the same base name, compared
  case-insensitively, anywhere in the zip. `__MACOSX/` and dotfiles are ignored. An orphan image or an orphan JSON is
  a failed row; it never aborts the import.
- **JSON:** each one is the bare `response` (or a whole exchange document) and goes through `parseExchangeUpload` and
  `normaliseResponseFields`, as in § Flow 3. Unknown fields go to `notes`.
- **Limits:** `MULTI_IMPORT_LIMITS`, 50 pairs and 50 MB. Over a limit, the zip is rejected before any image is decoded.
- **Per pair:**
  1. decode the image;
  2. flatten a copy for the dHash only (ADR-012 §3; onto black, RGB × α, which is what `maskCircle` leaves outside
     the cap: decided in CAP-121);
  3. WebP ≤ 1024, alpha kept;
  4. dHash;
  5. in-zip guard (12);
  6. `POST /uploads`, then `POST /scans/analyse` with `useAi: false`;
  7. brand + variant check (`GET /caps?brand=`), skipped when `isUnknownBrand` (ADR-014 §7); an unknown brand is
     never sent as `known` in step 6;
  8. `POST /caps` with `status: needsReview`, `source: external:<provider>` (`external:unknown` when the provider is
     missing), `aiModel`, `aiConfidence` = the brand confidence, and the defaults of features.md § Defaults when unsure.
- **Outcome of each row:**
  - **imported**;
  - **already in collection** (dHash): not saved;
  - **repeated in zip**: not saved;
  - **possible duplicate** (brand + variant): saved and flagged;
  - **failed**, with the reason.

## Backup (`capcollector.backup` v1)
Defined in CAP-80 (2026-11-21). Settings → "Export backup" writes a copy of the user's data that the user keeps. It is independent of AWS Backup.
```
capcollector-backup-<YYYY-MM-DD>.zip
├── backup.json
└── images/<capId>-top.webp · images/<capId>-underside.webp   (stored, not recompressed)
```
`backup.json`:
- `format`: `"capcollector.backup"`; `version`: integer (1). Importers accept every version ever emitted, like exchange.
- `exportedAt` (ISO instant), `contractsVersion` (e.g. `"0.3.0"`).
- `caps`: every live cap as `GET /caps` returns it, **without `imageUrls`** (presigned, short-lived). `images.*.key` is kept, and the file name maps to it. Tombstones are not included.
- `albums`: as `GET /albums` returns them.
- `missingImages?`: `[{capId, side}]` for photos that failed to download twice. The export continues.
- `photosOmitted?`: `true` when photos were left out on purpose (collections above 2 000 caps). Absent otherwise.
Import is a later story: ids, history and the merge policy are decided there.

## Also covered by this area
- Whole-collection export (JSON + CSV + images zip) and import (merge by `capId`, dry-run diff
  first) live on the same screen under "Backup". Import never deletes; it only adds or proposes updates.
