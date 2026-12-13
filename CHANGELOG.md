# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/);
one section per milestone tag (`v0.1.0-v0`, `v0.2.0-v1`, …), closed by the integrator.

## [Unreleased]

### V4

#### Added

- CAP-150: the catalogue number in print — a 5th line `Nº 0042` (5.5 pt) on the Ø 25 mm inside labels, inside the 21 mm text circle (the variant shrinks first; the brand never goes below 5 pt; no line for a cap without a number), `country · year · Nº 0042` on the disc front and `year · Nº 0042` in the sheet index cell; Nº / No. follows the UI language (T-print-001…003).
- CAP-149: the catalogue number in the app — Nº 0042 under the title on Detail (tap to copy) and in tile corners; "¿Dónde está?" reads "Álbum A · Hoja 3 · Fila 3 · Columna 5" (Caja/Marco for boxes and frames); «Nº catálogo» sort and a search hint for numbers; "¿Ya la tienes?" and Already in collection show the number (short ID as fallback); "Guardada · Nº 0042" toast after each new-cap Save, a numbered batch summary and numbered multi-import rows (T-app-294…304).
- CAP-148: every new cap gets a sequential catalogue number from `COUNTER#catalog` (a failed create burns its number, never reused); PATCH rejects `catalogNo`; `GET /caps` matches a numeric `q` (`42`, `0042`, `#42`, `Nº 42`) only by number and sorts with `sort=catalog`; one-off `npm run backfill:catalog -w @capcollector/api -- [--dry-run]` numbers existing caps in creation order with `source: system` history (T-api-121…129). Edu runs the backfill after the deploy (see `api/README.md`).
- CAP-147: ADR-016 catalogue number spec — shared v0.10.0 (`Cap.catalogNo`, server-assigned and rejected by `CapPatch`; `formatCatalogNo`, `parseCatalogQuery`, `pocketPosition`, `catalogCounterSk`; `Source` gains `system`), openapi 0.10.0 (`q` number match, `sort=catalog`), data-model `COUNTER#catalog`, SCREENS § Catalogue number, physical-link (T-shared-015).
- CAP-141: "by NaevaTec" footer on sign-in and a new About screen (Collection ⋯, last): version line with commit and build day, native app version on iOS/Android, tap to copy, "Powered by" with the stacked logo linking to naeva.com, trademark and MIT licence lines; Settings' version row opens About (T-app-286…293).
- CAP-140: NaevaTec credits spec — sign-in "by NaevaTec" footer and About screen (#10) in SCREENS.md, NaevaTec logo assets with usage rules in `doc/spec/design/brand/`, trademark note in README and LICENSE (docs only).
- CAP-139: "Pegar texto de otra IA" in the cap form (edit, manual entry, AI review): the paste is repaired (mojibake), sent to `/extract/text`, and comes back as tickable per-field suggestions; nothing is overwritten without a tick, notes are appended, and Edit records `external:pasted` (T-app-279…285).
- CAP-138: `POST /extract/text` wired: Lambda `extract-text` with the JWT authorizer, `bedrock:InvokeModel` on the scans-analyse model only, 20 s, 30-day logs, no table or S3 (T-infra-061).
- CAP-137: `POST /extract/text` handler: another AI's prose → our fields through a text-only Bedrock call with our guide, normalised like an exchange answer; nothing stored, the text is never logged (T-api-115…120).
- CAP-136: ADR-015 "Paste from another AI" spec; shared v0.9.0 (`ExtractTextRequest`/`Response`, `extractTextInstructions`, per-run `repairMojibake`, route `POST /extract/text`), openapi, SCREENS (T-shared-014).
- CAP-135: the multi-import summary is a responsive grid of tiles with square, round thumbnails (no more stretched ellipses in Safari); an unknown brand is never sent as `known` and skips the brand + variant check (T-app-270…272).
- CAP-134: `/scans/analyse` never matches unknown brands ("Unknown", "Desconocida", "?"…) by name, on the `known` path or on the AI answer; dHash matching is unchanged (T-api-113, T-api-114).
- CAP-133: "¿Ya la tienes?" banner on AI review and after Identify with AI: up to 3 similar caps with photo, brand · variant, location code and short ID; Es esta → Already in collection, Es otra hides it. Already in collection shows the code and short ID (T-app-273…278).
- CAP-132: `/scans/analyse` returns up to 3 `similar` caps on every non-duplicate outcome (same normalised brand with any variant, or dHash within 2 × threshold), ranked by matching fields; at most 25 candidates read, no extra AI call (T-api-107…112).
- CAP-130: Manual entry has "Identificar con IA" once a top photo is uploaded: one `/scans/analyse` per photo; a duplicate opens Already in collection and Back restores the form; otherwise the AI fills only untouched fields, then the new-cap defaults; Save records `bedrock:<model>` (T-app-264…269).
- CAP-131: ADR-014 "¿Ya la tienes?" spec — `/scans/analyse` returns up to 3 `similar` caps (same normalised brand with any variant, or dHash within 2 × threshold), ranked by matching fields; unknown brands never match by brand (`isUnknownBrand`, exchange.md § Multi-import step 7). shared v0.8.0 (`SimilarCap`, optional `AnalyseResponse.similar`), openapi, SCREENS #3/#4 (T-shared-012, T-shared-013).
- CAP-129: SCREENS #5 spec — "Identify with AI" in Manual entry once a top photo is attached: dHash first (near-match → Already in collection, no AI), otherwise the AI fills only empty fields.
- CAP-128: Sign in with Apple requests the e-mail scope (iOS plugin and web popup); a refused sign-in shows the sub and the e-mail, each with a copy button and the setting it goes in. `app/README.md` explains the one-time Share/Hide choice and how to revoke (T-app-261…263).
- CAP-127: new setting `account-emails` (SSM, created by `settings:bootstrap`) passed as `CAP_ACCOUNT_EMAILS` to auth-apple, auth-google and auth-refresh only. Run `settings:bootstrap` once before the next deploy.
- CAP-126: sign-in resolves the user by verified e-mail through `account-emails` after the explicit sub maps, so Apple and Google open the same collection; refresh accepts those uids; the 403 names the sub and the e-mail, and logs never include either.
- CAP-125: ADR-013 account linking spec. Apple and Google sign-ins resolve to one user by verified e-mail through the optional `account-emails` setting (`email=uid`), after the explicit sub maps; Apple requests the e-mail scope; a 403 names the sub and the e-mail. OpenAPI v0.7.0 (auth descriptions and 403s, no schema change), SCREENS § Sign-in.
- CAP-123: the album print can produce Ø 25 mm inside labels (type, brand, variant, country) that mirror the sheet's pockets, or flow densely with the pocket number when the sheet doesn't fit A4. "What to print" is three checkboxes (Discs, Inside labels, Sheet index), remembered per device, with the PDF in that order (T-app-249…254).
- CAP-121: multi-import from an external AI. Import › Varias chapas gives the prompt, the empty template and the photo-format card; the AI's zip of cut-out caps is paired by file name and checked per cap with no AI call (in-zip dHash guard, `/scans/analyse` with `useAi: false`, brand + variant flag). New caps are saved as needsReview with the external source, and an on-screen summary has retry for failed rows (T-exchange-001/002, T-app-240…248).
- CAP-122: inside-label spec. The album print can also produce Ø 25 mm single-sided labels that go inside the cap (type, brand, variant, country; no album code, so a moved cap keeps a valid label). SCREENS #8 "What to print" becomes three checkboxes: Discs, Inside labels and Sheet index (physical-link.md § Inside labels).
- CAP-119: ADR-012 multi-import spec. An external AI can return several cut-out caps from one tray photo as a zip (one image plus its JSON per cap); every cap is saved as needsReview after the per-cap dHash check, as a stated exception to ADR-003. exchange.md § Multi-import, SCREENS #9 renamed Import, shared contracts v0.6.0 (`multiImportInstructions`, `MULTI_IMPORT_TEMPLATE`, `MULTI_IMPORT_LIMITS`; T-shared-011).
- CAP-113: Sign in with Google on Android. The Kotlin `GoogleSignInPlugin` uses Credential Manager with the Web client id and the S256 PKCE nonce, then the same `POST /auth/google` flow as the web. A cancel is silent. The biometric permissions the library merges in are stripped, so the app keeps three. Setup (Android OAuth client, SHA-1) is in `app/README.md` (T-app-231…236).
- CAP-112: Android app shell. `app/android/` is a Capacitor project with the same bundle id and CapCollector naming; the manifest asks only for internet, camera and coarse location, opens `collectors://cap` deep links and turns backup off. It has an adaptive icon from the brand mark, a Kotlin `PlaceNamePlugin` (on-device Geocoder, no Play services) and the hardware back button. Sign-in on Android comes in CAP-113. The release APK steps are in `app/README.md` § Android (T-app-223…230).
- CAP-111: Sign in with Google on the web, under the Apple button. Google Identity Services loads lazily on the first render, the S256 PKCE nonce is drawn per attempt, and `POST /auth/google` is called with `{ idToken, codeVerifier }`. A 403 shows the Google sub to map, with a copy button. The button appears only with `VITE_GOOGLE_CLIENT_ID` and never on iOS. Setup in `app/README.md` § Google sign-in (T-app-212…218).
- CAP-109: `auth-google` wired like `auth-apple` (public route, table grant, session secret). New SSM settings `google-client-ids` and `google-identities` (created `unset`; `auth-refresh` also reads the identities), and `https://localhost` in the example and fixture `app_origins` for Android (T-infra-059). Existing targets run `settings:bootstrap` before the next deploy.
- CAP-108: `POST /auth/google` verifies the Google ID token (RS256 against Google's JWKS, cached with a 60 s floor between unknown-`kid` refetches; `iss`, `aud`, `exp`, `email_verified`, PKCE nonce), maps the Google `sub` to a uid through `google-identities` (unmapped → 403 with the sub) and issues the same session as Apple.
- CAP-107: contracts v0.5.0 for ADR-011 (Sign in with Google and the Android build): `GoogleSignInRequest` and `POST /auth/google` in `ROUTES` and the openapi; the exchange instructions never translate brand, variant, producer or text on the cap, and enum fields take codes (T-shared-010).
- CAP-114: an external AI answer for a stored cap now offers its notes (plus ignored and unparseable values) in the edit form as an "Add to notes" suggestion, unticked by default. A ticked save appends them under a `<source> (<date>):` header within the 2000-character limit and records the exchange source in history (T-app-206…211).
- CAP-110: `@capacitor/android` 8.6.0 (MIT) in the app workspace, the same version as `@capacitor/ios`, for the Android build (ADR-011 §4). The Capacitor plugins in use already ship Android modules; the `android/` project comes in CAP-112.
- CAP-101: public `README.md` for anyone who wants to use or self-host CapCollector. It has badges (CI, dynamic coverage, licence, stack), a callout that the app is for personal use on iOS and needs your own AWS account and Apple Developer account, the features and architecture, self-hosting step by step from `infra/config/example.dev.json`, and a "Make it yours" table. Also `LICENSE` (MIT, © Naevatec, Tikal Technologies S.L.) and `doc/maintainers.md` (the agent workflow). The spec is neutral: "the owner" instead of a name, and Segovia as the place example.
- CAP-100: year and place defaults for a new cap: an empty `year` is the current year, and `acquiredWhere` is the current place ("Locality, Region", with the country only when foreign), both marked "default — check". On the iPhone the place comes from an in-app `PlaceNamePlugin` (when-in-use, reduced accuracy, on-device `CLGeocoder`, names only, one lookup per batch); on the web it is the last place used. Location usage string (en/es) and coarse location in the privacy manifest (T-app-197…204).
- CAP-98: form defaults when unsure (new caps only): `acquiredOn` today, steel and pry-off marked "default — check", `type` guessed from brand, producer, description and text on the cap and marked "guessed — check". A cap is saved as `needsReview` while a guess or a non-empty AI-unsure value is still unchecked; edit mode is unchanged and `year` is never defaulted (T-app-192…196).
- CAP-97: Spanish UI by default with Settings → Language (Español · English), chosen per device and applied without a reload. `es.json` has all 585 keys; countries, enum labels, dates and numbers are localised (Spanish collation, accent-insensitive search). Every `POST /scans/analyse` sends `language`, exchange bundles use `exchangeInstructions(language)`, and the PDF follows the language (T-app-185…191).
- CAP-96: the Bedrock system prompt is `exchangeInstructions(language)` from `AnalyseRequest.language`, on new scans and re-identify; with no language it stays the English `EXCHANGE_INSTRUCTIONS` (T-api-058, T-api-092…095).
- CAP-95: contracts v0.4: `UiLanguage` (`es` | `en`, `DEFAULT_LANGUAGE = es`), optional `AnalyseRequest.language` and `exchangeInstructions(language)`; openapi 0.4.0. Spec: CONVENTIONS § Language, features.md § Defaults when unsure (AI best guesses and form defaults), SCREENS.md § Language (T-shared-009).
- CAP-84: batch mode 3/3 (ADR-009): each cap in a tray goes through AI review, Already in collection or Manual entry with an "n of N" strip. Save moves to the next cap. One ordinary scan per cap, the next 2 prefetched, and an intra-batch dHash guard of 12 (no extra AI call for in-tray duplicates). State is persisted, so closing the app resumes where you were (Continue · Abandon banner). The summary leads to Plan albums (T-app-150…158).
- CAP-83: batch mode 2/3: Scan gets a Single · Batch switch (remembered per device; "Upload tray photo" on the web). The Tray adjust screen shows the detected caps as numbered, editable circles (move, resize, add, remove, 30 max). Start crops each one from the full-resolution photo into an on-device `BatchStore` (IndexedDB); the tray photo is never kept. `encodeWithin` is now shared by single and batch capture (T-app-140…149).
- CAP-82: batch mode 1/3 (ADR-009): on-device tray segmentation in pure TS. `detectCaps` finds up to 30 caps in reading order (touching caps split, border caps flagged uncertain), and `cropCircle` turns each into a `CapPhoto` with the single-capture dHash contract. No UI yet (T-vision-001…012).
- CAP-80: backup export from Settings: one zip with `backup.json` (`capcollector.backup` v1: all live caps without `imageUrls`, albums, `missingImages`, and `photosOmitted` above 2 000 caps) plus one WebP per photo; share on iPhone, download on the Mac; format in `exchange.md § Backup` (T-app-136…139).
- CAP-79: contracts v0.3 in the app: sheet pockets show photos from `thumbUrl` (falling back to the placeholder), Collection understands `?brand=` with a removable chip, Detail links to all caps of the brand, and Stats has "By brand" bars (T-app-133…135).
- CAP-58: Stats tab computed on the client (totals; bars by country, type, year or decade, status, added per month; country/type/needs-review bars open a filtered Collection) and Settings (default album, pocket/pitch per album, scans & AI cost, About).

#### Changed

- CAP-146: `.envrc` loads Node from `.nvmrc` (24) through nvm with direnv's `use node` (and `watch_file .nvmrc`), so the main checkout and every worktree run Node 24; it prints a hint instead of failing when nvm or Node 24 is missing.
- CAP-145: CLAUDE.md and README say Node 24 (Node 22 retired; docs only).
- CAP-144: every Lambda (handlers, authorizer, stubs, CDK providers) runs on `nodejs24.x`, esbuild targets `node24`; T-infra-062 rejects any function on Node 22 or older.
- CAP-143: the toolchain moves to Node 24 (Node 22 retired): `engines.node` `>=24`, `@types/node` `^24`, CI `node-version: 24` in every job, and a root `.nvmrc` with `24`.
- CAP-142: the root and every workspace `package.json` now carry the release version (`0.8.0`, from `v0.8.0-v3`) instead of `0.0.0`, so the app shows a real version; `/integrate --release` bumps the versions in the same commit that closes the CHANGELOG section.
- CAP-124: one set of "defaults when unsure" for every capture path. `capture/defaults.ts` `newCapDefaults` fills only empty fields (today, current year, guessed type, steel / pry-off, place); the form and multi-import both use it, so multi-import now also fills year and type, and adds a notes line naming the defaults used (T-app-255…260).
- CAP-120: the external-AI screen is now called "Import" / "Importar" instead of "Exchange" / "Intercambio" (screen heading, Collection ⋯). The route, file names, i18n keys and `capcollector.exchange` format are unchanged (T-app-237…239).
- CAP-115: the Collection's "recently added" row shows only without filters and past 12 caps: 8 small thumbnails in a horizontal row on its own band. The grid gets a heading ("All · N", or the active filters) that replaces the count line, so a small collection no longer shows the same cap twice (T-app-219…222).
- CAP-105: the owner's target config (`infra/config/<inst>.<stage>.json`) is no longer tracked; `infra/config/.gitignore` keeps only `example.dev.json`. `CAP_CONFIG_DIR` overrides the config directory, a missing config points to the template, and infra tests and CI synth use the neutral fixture `infra/test/fixtures/config/test.dev.json`. A grep guard keeps owner details out of `infra/` (T-infra-056…058).
- CAP-104: neutral app repo: the place examples use the spec's Segovia; the Apple Team ID moved out of `project.pbxproj` into a gitignored `app/ios/App/Local.xcconfig` (included from the tracked `CapCollector.xcconfig`, with an `.example`); the app docs use `<ApiUrl>` / `<WebUrl>` placeholders (T-app-205).
- CAP-103: CI publishes a dynamic coverage badge. After every green push to `main`, the `coverage-badge` job writes a shields.io endpoint JSON ("97% lines · 88% branches", floored) to the orphan `badges` branch. Only that job gets `contents: write`; it is not part of `ci-gate` and has no third-party service (`tools/ci/coverage-badge.ts`, T-infra-054/055).
- CAP-102: cost-allocation tag values come from a required `tags: { project, owner }` key in the target config, instead of the hardcoded `EIM_CAP` / `eiglesia4`. They feed the app tags, Backup, the budget filter and `settings:bootstrap`. naeva/dev keeps its values, so its synth is unchanged. New neutral `infra/config/example.dev.json`; the installation name `example` is refused (T-infra-050…053).
- CAP-91: CI: docs-only PRs (only `.md` files, never `TEST.md`) skip `test` and `synth` and get prettier on the changed Markdown only. A push to `main` always runs the full CI, and `ci-gate` fails if the detector fails (`tools/ci/docs-only.ts`, T-infra-048/049).
- CAP-85: batch "Review skipped" re-analyses a skipped cap when a near-duplicate (dHash ≤ 12) was saved later in the same batch. It keeps the same `scanId` with no re-upload, and the server answers Already in collection without calling the AI, so the same cap cannot be saved twice (T-app-159).
- CAP-71: Settings (scans & AI cost) and Stats (added per month) read an injectable clock (`AppContext.now`, `clockOf`); T-app-123 no longer depends on today's date, new T-app-124.

## [v0.8.0-v3] – 2026-11-30

V2 and V3: capture with AI review, duplicate check, batches, physical album, Import (external AI), deployed and in use.
Tagged on `main` of 2026-11-30 (CAP-142); V2 shipped inside V3, so `v0.5.0-v2` was never tagged. The tagged tree
also contains the V4 work merged so far, listed under [Unreleased].

### V2

#### Added

- CAP-87: `@jsquash/webp` 1.5.0 (libwebp compiled to wasm, Apache-2.0 / BSD) in the app workspace. It is the WebP encoder fallback for Safari and the iPhone app (ADR-010 §1), lazy-loaded by CAP-88.
- CAP-63: `POST /scans/analyse` runs the ADR-004 brand + variant re-check from `known.brand`/`known.variant` when `useAi` is false (external-AI answers get the server-side step 3; adapter never called).
- CAP-45: Exchange screen — `request.zip` built on the client (single and batch), Share/Download, Copy prompt/JSON, pending list with status chips, upload answer (format/version check, requestId match or attach to a cap, dHash warning, ignored fields), continue to review with `source: external:<provider>`.
- CAP-43: AI review screen — form in `ai-prefilled` mode with unsure fields (confidence < 0.7) highlighted, Save with `source: bedrock:<aiModel>`, Ask again with `known` edits, Add underside, Re-identify from Detail with per-field Accept.
- CAP-42: "Already in collection" screen — reason line, new vs stored photo, opt-in field diff (nothing ticked), "+1 quantity", "Replace top photo" (with its `dhash`), PATCH of only the ticked changes, variant path with `variantOf`, discard.
- CAP-41: scan screen and capture flow — circular guide, Shoot / Library (web: Upload photo), optional underside, upload, dHash, `POST /scans/analyse`, routing to the three outcomes, 503 sheet, "Use AI identification" setting; manual entry pre-filled from a scan.
- CAP-36: client dHash (64-bit, BT.601 luma, 9 × 8 area average, MSB-first hex) of the square inscribed in the cap circle, and the circular crop of the capture photo (ADR-004 §1).
- CAP-39: Bedrock vision adapter (ADR-004 §3, ADR-008 §7) — Converse with `EXCHANGE_INSTRUCTIONS`, top/underside
  WebP and the field schema + `known` (600 tokens, temperature 0, 8 s); the answer goes through the exchange-upload
  parser; brand confidence < 0.4 → `unidentified` with suggestions; throttling/5xx/timeout → 503; tokens and cost on the
  Scan (`prices.ts`, overridable); `CAP_VISION=bedrock|fake|off`, `fake` by default on `api:local` (T-api-058…064).
- CAP-33: `collectors://cap/<capId>` deep links open the cap detail on iPhone — `CFBundleURLTypes` scheme
  `collectors`, `Platform.onDeepLink` (Capacitor `appUrlOpen`, web no-op), id validated with the shared `Ulid`, anything
  else ignored (T-app-062, T-app-063).
- CAP-48: `exchange-requests-{list,create,patch}` get the table grant (closes SPEC-GAP CAP-15); T-infra-016 now
  checks that every handler using the repositories has the table. Deploy together with CAP-44.
- CAP-46: `fflate` ^0.8.3 in `app` (tiny, dependency-free ESM zip) for building `request.zip` exchange bundles on the
  client (CAP-45).
- CAP-44: exchange requests API (ADR-007) — `POST /exchange/requests` registers a downloaded bundle as `waiting` with
  a 30-day `ttl` (409 on a duplicate `requestId`, scan linked in the same transaction), list newest first with
  `expired` computed on read, PATCH `waiting → answered` (needs `provider`) → `reviewed`; real
  `DynamoExchangeRepository` (T-api-051…057). Needs the CAP-48 table grant before deploy.
- CAP-38: `@aws-sdk/client-bedrock-runtime` ^3.1161.0 in `api` (same line as the other `@aws-sdk/*`, one shared
  `@aws-sdk/core`) for the Bedrock vision adapter (CAP-39).
- CAP-37: scans API (ADR-004) — `POST /scans/analyse`: dHash Hamming over the user's live caps (≤ `CAP_DHASH_THRESHOLD`,
  default 10 → `duplicate` with the AI never called), `useAi=false` → `unidentified`, `VisionAdapter` interface with a
  stub (unavailable → Scan stored, 503), brand + variant re-check over GSI2; every call stores a `Scan`; `GET /scans`
  newest first with cursor (T-api-042…050).
- CAP-40: infra for scans — required `ai: { modelId, dhashThreshold }` in `infra/config/*.json` (naeva/dev:
  `eu.anthropic.claude-haiku-4-5-20251001-v1:0`, threshold 10); new grant `bedrock` (`bedrock:InvokeModel` on the
  configured model / inference profile only) for `scans-analyse`, which also gets `images-get`, `CAP_BEDROCK_MODEL_ID`,
  `CAP_DHASH_THRESHOLD` and 1024 MB / 20 s; cost guard: daily Bedrock invocations alarm (> 300) on the new
  `cap-<inst>-<stage>-alerts` topic, e-mail from SSM `alert-email` (T-infra-028…031).
- CAP-32: `@capacitor/app` 8.1.2 in `app` (same major as `@capacitor/core`) for `collectors://` deep links (CAP-33);
  SPM `Package.swift` synced; the root Capacitor import boundary already covers `@capacitor/*`.

#### Changed

- CAP-94: the iOS target, scheme (shared `CapCollector.xcscheme`, `ios.scheme` in `capacitor.config.ts`), product and Swift module are now named `CapCollector`. `App.xcodeproj`, the `App/` folder, the bundle id, entitlements and `Info.plist` paths stay as they are, because Capacitor hardcodes them. See `app/README.md` § Xcode names (T-app-184).
- CAP-93: photos picked in the form send their dHash: `POST /caps` for a new cap, and the `PATCH` for each replaced side when editing. A cap entered by hand is now found by a later scan's duplicate check ("Already in collection", no AI call). A replaced scan photo takes its new hash (ADR-004; T-app-181…183).
- CAP-92: photos picked in the form (Manual entry, edit, the review's "Add underside photo") go through the crop check, shown as a sheet that keeps the form values. The "Crop photos to a square" toggle is gone. Exchange answer photos keep the centred crop, since they were already cropped when the request was built (ADR-010 §2; T-app-178…180).
- CAP-89: every single capture (camera, library, upload, top and underside, pocket scans) now goes through a crop check. `detectCaps` places one circle (the most central confident one, else the largest, else a centred 40 % circle), which the user can move and resize, then Use photo crops it at full resolution with `cropCircle`, the same path as batch. The circle editor is shared with Tray adjust (ADR-010 §2; T-app-171…177).
- CAP-88: when the canvas can't encode WebP (Safari, the iPhone app), captures are encoded with libwebp wasm (`@jsquash/webp/encode`, lazy-loaded, about 120 KB gzip). The fallback is remembered per session, and "can't save WebP" appears only when both fail. Covers every capture path (ADR-010 §1; T-app-165…170).
- CAP-90: "⋯" and sort menus close on an outside tap or Escape, and only one is open at a time. Cancel on Scan is always visible and goes back to the album sheet for a pocket scan, otherwise to the Collection (ADR-010 §3; T-app-160…164).
- CAP-73: naeva/dev `ai.modelId` is now `eu.anthropic.claude-haiku-5-5`; the Bedrock grant (inference profile + any-region foundation model) and the invocations alarm follow from it; `infra/README.md` § Bedrock model (T-infra-030, T-infra-046).
- CAP-72: the Bedrock vision adapter is ready for Claude Haiku 5.5: EU price entry, thinking disabled and no `temperature` for 5.5 (per-model capability map), and only `text` blocks parsed (T-api-086…088). The model switch itself is CAP-73.

### V3

#### Added

- CAP-77: `albums-sheet` gets `images-get` (`s3:GetObject` on image objects only) so the sheet view can presign pocket thumbnails (T-infra-027, T-infra-047). Deploy with CAP-78.
- CAP-78: the sheet view returns a presigned `SheetPocket.thumbUrl` (single 15-min `presignGet()`), and `GET /caps?brand=` filters by normalised brand together with the other filters (T-api-089…091). Deploy with the CAP-77 grant.
- CAP-75: initial layout: plan every unplaced cap into the chosen albums (type → country → brand, a new sheet per type and a new row per country), preview by sheet, apply in order (resumable), then print discs and the sheet index for the planned sheets (T-app-127…132).
- CAP-76: contracts v0.3.0: `GET /caps?brand=` (normalised brand, GSI2) and optional `SheetPocket.thumbUrl` (T-shared-008).
- CAP-65: native Sign in with Apple through an in-app Swift Capacitor plugin (AuthenticationServices, no scopes, PKCE nonce), replacing @capacitor-community/apple-sign-in in the app code.
- CAP-54: print insert discs (Ø pocket − 3, mirrored backs with QR, calibration square) and an A4 portrait sheet index; print screen with scopes; a deep link opened while signed out resumes after sign-in.
- CAP-53: place caps — next-free pocket proposal on save (Yes / Choose… / Not now), Detail "Where is it?" assign/move/swap/remove with the sheet grid in pick mode or a typed code, 409 → Swap offer, sheet long-press, "Put this one in A·3·17" from Already in collection.
- CAP-56: App Store readiness — single 1024 px app icon and light/dark launch image rendered from SVG sources (`app/design/`), Info.plist release keys (encryption exemption, full screen, portrait), `PrivacyInfo.xcprivacy`, version 0.5.0 (1), TestFlight checklist in `app/README.md`.
- CAP-52: Albums screen (list, create/edit with next free letter, 409 inline) and album sheet view (`cols × rows` grid mirroring the physical sheet, sheet navigation, thumbnails or brand placeholders); tap pocket → Detail, empty pocket → scan pre-assigned via `CapInput.location`; `A·3` in search opens the sheet.
- CAP-59: `caps-location-put` gets `images-get` (it returns `{ cap, swapped? }` with presigned `imageUrls`, CAP-50);
  T-infra-027 now derives the Cap-returning handlers from the API sources (`withImageUrls`).
- CAP-50: cap location API — `PUT /caps/{id}/location` in one transaction (cap, GSI1, `LOCK#`, history) with `swap`, `DELETE` to clear (idempotent), location accepted on `POST /caps`; 409 names the occupant, 404 unknown letter, 422 geometry or kind mismatch.
- CAP-57: backups — AWS Backup vault + plan `cap-<inst>-<stage>` with a daily 03:00 UTC rule on the table
  (`ops.backupRetentionDays`, naeva.dev 35; no cold storage; vault follows the stack's removal policy); images bucket
  expires noncurrent versions after 90 days (replaces their IA transition) and keeps the 7-day multipart abort;
  restore runbook in `infra/README.md` § Backups (T-infra-036…038).
- CAP-55: app dependencies for client-side insert-card PDFs — `pdf-lib` ^1.17.1, `qrcode` ^1.5.4 (+ `@types/qrcode` dev); used by CAP-54.
- CAP-51: operations — required `ops` config (`budgetEur`, `logRetentionDays`; naeva.dev 10 / 30); alarms on the
  alerts topic for API 5xx (≥ 5/5 min), Lambda errors (≥ 3/5 min per function, `MAX(METRICS())` in groups of ≤ 9),
  DynamoDB read + write throttles and authorizer throttles; monthly AWS Budget filtered by `project=EIM_CAP` (80 %
  actual, 100 % forecast, e-mail under `HasAlertEmail`); configured retention on every log group, CDK's S3 auto-delete
  provider included (`LogRetention`); the four mandatory tags on CDK's raw provider resources (T-infra-032…035).
- CAP-49: Albums API — list / create / patch (GRANDE 6 × 7 defaults, 409 on taken letter, kind change or shrink below an occupied pocket), sheet view over GSI1 and next free pocket; `DynamoAlbumRepository` with conditional puts.

#### Changed

- CAP-74: copper crown-cap brand mark on the app icon, the light and dark launch screens, sign-in and the web favicon / apple-touch-icon; replaces the old ring-and-dot drawing (T-app-094, 125, 126).
- CAP-70: method — one persistent worktree per dev agent (`../capcollector-wt/<agent>`, `agent-worktrees.sh`), the integrator works in the main checkout, `.project_name` + `AGENT_NAME` session naming with the `claude-agent` launcher; CLAUDE.md code fence fixed.
- CAP-69: the monthly AWS Budget has no fixed `BudgetName` (CloudFormation generates it), so a replacement (setting or changing `alert-email`) no longer fails with "same name but a different internalId"; found by the `Name` tag `cap-<inst>-<stage>-monthly` or the `MonthlyBudgetName` stack output (T-infra-045).
- CAP-67: `settings:bootstrap`/`restore` pass the put-parameter input through a private temp file (mkdtemp, 0600, removed in `finally`) instead of `--cli-input-json file:///dev/stdin`, which failed on macOS; README notes bootstrap comes before the first deploy.
- CAP-66: removed `@capacitor-community/apple-sign-in` (pinned Capacitor 7) and re-synced iOS; `CapApp-SPM/Package.swift` now resolves on Capacitor 8.6.0 with the in-app plugin from CAP-65.

## [v0.2.0-v1] – 2026-11-13

V1: sign in, catalogue and browse on the web (Mac) and iPhone. Tagged on the `main` of 2026-11-13 (946af60):
V1 and V2–V4 merges are interleaved, so the tagged tree also contains the V2–V4 work listed under
[Unreleased]. Includes the V0 foundation (CAP-11…13); `v0.1.0-v0` was never tagged.

### Added

- CAP-64: web Sign in with Apple prepares the SDK and PKCE before the tap and opens the popup synchronously, so Safari no longer blocks it; a blocked popup and Apple error codes are shown.
- CAP-62: HTTP API CORS allows any origin (`*`) with `allowCredentials: false` — API Gateway rejected
  `capacitor://localhost` ("Invalid format for origin") and the session is a bearer token, not a cookie (architect
  decision 2026-11-09, ADR-008 note); the API no longer imports `WebUrl`, so domains need no special deploy order.
  `app_origins` now feeds only the images bucket CORS (explicit list) and accepts `http(s)://host[:port]` or exactly
  `capacitor://localhost`. `HttpApi` keeps its logical ID: CORS updates in place (T-infra-042).
- CAP-60: the stacks never create the six `/cap/<inst>/<stage>/*` SSM settings, they only read them (fixes the
  `cap-naeva-dev-data` "already exists" deploy failure); `settings:bootstrap` / `settings:show` / `settings:restore`
  (`infra/lib/settings.ts`, AWS CLI, values never printed nor in argv); migration runbook in `infra/README.md`
  § Settings; `infra/.local/` gitignored (T-infra-039…041).
- CAP-31: the share link is the HTTPS mirror `<VITE_WEB_URL>/cap/<capId>` on iPhone and Mac (amended ADR-008 §5);
  new optional `VITE_WEB_URL` (bare https origin, validated at load); without it the web falls back to
  `location.origin` and the iPhone shares text only; `collectors://` share branch removed (T-app-060, T-app-061).
- CAP-25: cap form (SCREENS.md #5, ADR-003 modes `empty | edit`) on `/new` and `/cap/:id/edit` — brand autocomplete,
  ISO country search, enum selects, tag chips, inline `CapInput` validation and 422 `Problem.errors[]` per field;
  photos resized client-side to WebP ≤ 1024 px and uploaded via presigned PUT with retry; `POST /caps` or a PATCH with
  only the changed fields; in edit mode a "Needs review" toggle sends `status` only when it changes (T-app-048…059).
- CAP-28: native Sign in with Apple sheet on iPhone (`@capacitor-community/apple-sign-in`, `clientId` = bundle id,
  PKCE nonce/state; cancel by error code 1001, message as fallback); on 403 the sign-in screen shows the Apple `sub`
  decoded locally with Copy for the allow-list; `App.entitlements` + Xcode `CODE_SIGN_ENTITLEMENTS` and
  `DEVELOPMENT_TEAM` committed (T-app-044…047).
- CAP-35: `caps-create` and `caps-patch` get `images-get` (`s3:GetObject` on the images bucket) so the presigned
  `imageUrls` they return since CAP-30 download; T-infra-027 requires it for every Cap-returning handler.
- CAP-30: API adopts contracts v0.2 — `Cap.imageUrls = { top, underside? }` (15-minute presigned GETs) on caps
  list/get/create/patch, shared `AppleSignInRequest`/`RefreshRequest`/`Session`/`Healthz`/`UploadRequest`/
  `UploadResponse`/`Problem` schemas, local server on shared `ROUTES`, `refreshSk()`, `CapPatch` `null` clears a field.
- CAP-29: custom domains — optional `domains: { web, api }` in `infra/config/*.json` (naeva/dev:
  `caps.naevatec.com`, `api.caps.naevatec.com`); CloudFront alias + us-east-1 ACM certificate and a regional API
  Gateway domain + mapping, both ARNs read from new SSM settings `web-certificate-arn` / `api-certificate-arn`
  (never passed to a Lambda); outputs `WebDomainTarget` / `ApiDomainTarget` for the GoDaddy CNAMEs; with domains the
  API CORS origin comes from config instead of importing `WebUrl`; `--context domains=off` for the first rollout;
  runbook in `infra/README.md` (T-infra-024…026).
- CAP-24: cap detail screen (SCREENS.md #6) — top/underside photo swap, chips, Quantity · For trade · Added tiles,
  fields card (incl. `textOnCap`), "Where is it?" row, same-brand variants carousel, history newest first, Share
  (`collectors://cap/<id>` until CAP-31 switches to the HTTPS link) and soft Delete with confirm sheet and toast.
- CAP-27: integrator housekeeping — `zod` declared in `api`, `@capacitor-community/apple-sign-in` 7.1.0 in `app` (SPM
  `Package.swift` synced; native sheet wiring is CAP-28); Capacitor import boundary moved to the root `eslint.config.js`
  (`app/eslint.config.js` removed, T-infra-023); `.prettierignore` covers `cap sync` output; API CORS allows the
  CloudFront `WebUrl` imported from CollectorsData; `infra/lib/routes.ts` = shared `ROUTES` + per-handler wiring
  (T-infra-016 now checks wiring; openapi parity only in T-shared-006); internal workspace deps declared `"*"`
  (T-infra-015).
- CAP-23: collection screen (SCREENS.md #1) — count header, sort sheet, debounced search, type/country/needs-review
  chips (AND), recently-added strip, 3-column round tiles (`imageUrls.top` or brand-hued placeholder), cursor infinite
  scroll, iOS pull-to-refresh, empty states, query/scroll restored on back navigation.
- CAP-26: contracts v0.2 — `shared/src/routes.ts` (single route manifest), `schemas/http.ts` (Problem, Healthz, Session,
  AppleSignInRequest, RefreshRequest, UploadRequest/Response), `Cap.imageUrls`, `Location.albumId` (server-filled),
  `CapPatch` without defaults and with `null` to clear, `refreshSk()`; `openapi.yaml` 0.2.0 (security markers, auth and
  upload bodies, sort rules, examples); `doc/spec/` refreshed from OneDrive (method § Refreshing, CONVENTIONS tagging /
  deploy / image keys / source semantics, data-model REFRESH#, LOCK#, albumId).
- CAP-22: Sign in with Apple screen — PKCE verifier per attempt with `nonce = base64url(SHA-256(verifier))`, Apple JS
  popup flow on web (and for now on iOS), state check, 403/network/cancel/not-configured states, route guard, silent
  session restore at start, Sign out in Settings; `VITE_APPLE_SERVICE_ID` / `VITE_APPLE_REDIRECT_URI` config.
- CAP-20: uploads API — `POST /uploads` returns a 5-minute presigned S3 PUT for `<uid>/<uploadId>/<side>.webp`
  (`image/webp`, ≤ 1 MiB, signed Content-Type/Length, SSE-S3); ownership helpers for image keys and 15-minute presigned
  GET links (`_links.images`) ready for the caps handlers.
- CAP-19: auth API — `POST /auth/apple` (Apple JWKS verification, `aud` allow-list, PKCE nonce = S256(codeVerifier),
  single-user `sub` allow-list → 403), HS256 session JWT (1 h), hashed refresh tokens (`REFRESH#<hash>`, ttl 90 d)
  rotated on every `POST /auth/refresh` with replay → 401, simple-response Lambda authorizer emitting `uid`; refuses the
  `unset` SSM placeholder and short secrets.
- CAP-18: caps API — `POST/GET/PATCH/DELETE /caps`, `/caps/{capId}/history` and `GET /caps` (filters, accent-insensitive
  `q`, location-code search, sort brand/newest/country/year, cursor, `total` up to 5 000); history `HIST#` written in
  the same transaction, GSI2 kept in step, tombstone delete, PATCH applies only the fields sent.
- CAP-21: app foundation — Capacitor iOS project (`com.naevatec.collectors`), vanilla-TS shell with history router
  (10 routes) and tab bar Collection · Scan · Wishlist · Stats, `platform/` adapter (web + Capacitor, Capacitor imports
  fenced by lint), design tokens with self-hosted fonts, typed i18n, typed API client (401 → refresh → retry once),
  session store, Settings skeleton.
- CAP-17: API foundation — `defineHandler` (zod in, RFC 9457 Problem out, authorizer `uid`, no-store JSON, no bodies
  in logs), env config validated at cold start, ULID ids, `CapRepository` with an in-memory single-table emulator and
  a DynamoDB implementation (one `TransactWriteItems` plan for cap + `HIST#` + `LOCK#`, keys only from `shared`),
  Album/Scan/Exchange interfaces, `npm run api:local`; contract suite on both repositories (DynamoDB Local opt-in).
- CAP-16: the web build is served over HTTPS by CloudFront (default `*.cloudfront.net` domain, Origin Access Control,
  price class 100, HTTP/2+3, SPA fallback 403/404 → `/index.html`); the web bucket is private again (no website
  hosting, TLS only); images CORS allows the CloudFront origin; outputs `WebUrl` and `DistributionId` replace
  `WebsiteUrl`; `npm run deploy:web [-- --dry-run]` builds, syncs and invalidates from the stack outputs.
- CAP-15: `CollectorsApi` stack — HTTP API routed by `infra/lib/routes.ts` (identical to `openapi.yaml`), one arm64
  Node 22 Lambda per handler file (256 MB, 10 s, JSON logs 30 d), a shared 501 stub for routes not merged yet, Lambda
  authorizer (deny-all stub until CAP-19), per-function IAM, CORS from `app_origins`, throttling 10 rps; SSM settings
  (`allowed-apple-subs`, `apple-client-ids`, `session-secret`) created `unset` in `CollectorsData`; `infra/README.md`.
- CAP-14: V1 dependency batch — Capacitor 8 (core, cli, ios, camera, share, filesystem, preferences) and
  `@testing-library/dom` for `app`; AWS SDK v3 (DynamoDB, lib-dynamodb, S3, presigner), `jose`, `ulid` and
  `aws-sdk-client-mock` for `api`; root `diff` / `deploy` / `api:local` scripts; T-infra-015 checks that every declared
  dependency resolves and that workspaces only share code through `@capcollector/shared`.
- CAP-13: `CollectorsData` stack — private versioned images bucket (IA after 90 d, CORS for presigned PUT), public
  S3 website bucket for V1, single DynamoDB table (on-demand, PITR, TTL, GSI1/GSI2) from one table definition shared
  with `npm run db:create`; `deploy/docker-compose.yaml` with DynamoDB Local + S3 mock; optional `app_origins` config.
- CAP-13 (architect revision): AWS tags `project=EIM_CAP`, `UserName=eiglesia4`, `installation`, `stage` applied once
  at CDK app level, so every stack and taggable resource inherits them (CONVENTIONS.md § AWS tagging); they replace the
  `cap:project` / `cap:installation` / `cap:stage` tags (`cap:config_version` stays).
- CAP-12: contracts v0.1 — `@capcollector/shared` zod schemas and types (enums, Location + `A·3·17` parser, Cap /
  CapInput / CapPatch / CapHistory, Scan / Analyse, Album / SheetView / NextFree, `capcollector.exchange` v1 with upload
  parser and field normalisation), `keys.ts` as the single source of DynamoDB keys; `doc/spec/openapi.yaml` 0.1.0;
  `specs/data-model.md` Agreed; ADR-008 (variants as links, batch in V4, web in V1, Sign in with Apple, domain later).
- CAP-11: repo skeleton — npm workspaces (`shared`, `app`, `api`, `infra`), TypeScript strict, eslint + prettier,
  vitest with per-workspace projects and coverage gate, `TEST.md` catalog; `api` healthz handler; CDK app with empty
  `CollectorsData` / `CollectorsApi` stacks and the synth account guard; `CLAUDE.md`, `OWNERSHIP.md`, agent commands,
  git hooks, CODEOWNERS and CI with `ci-gate`; frozen spec copy in `doc/spec/`.

### Changed

- CAP-47 (method): after rebasing a `CAP-*` branch, push with `git push --force-with-lease origin CAP-<n>-<slug>`
  (never plain `--force`, never `main`); `/revise` keeps both sides of additive conflicts (`app.css`, `CHANGELOG.md`)
  and regenerates `TEST.md` with `npm run catalog`.
- CAP-34: method — `dev-infra` (`area-infra`) owns `infra/**` and `deploy/**`; `integrator` keeps merges, releases,
  dependencies, root configs, CI, hooks, tools, CHANGELOG and TEST.md under the new label `area-integration`
  (OWNERSHIP.md, CLAUDE.md, CODEOWNERS, `/next`, method.md).
