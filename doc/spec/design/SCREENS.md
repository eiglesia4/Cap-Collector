# Screens & navigation

**Status:** Proposed for discussion (2026-10-18)

Live, tappable mockups (Claude Design canvas): https://claude.ai/artifact/GRR9uys91J8RMkJzm3Ktqc

## Screen inventory
| # | Screen | Purpose |
|---|---|---|
| 1 | Collection (tab) | grid (each tile shows `Nº 0042`, v0.10), search (a number finds that cap, ADR-016 §3), filter chips, sort (adds «Nº catálogo»); recently added strip (only past 12 caps, unfiltered; a horizontal row of small thumbnails on a tinted band, visibly not part of the grid); the grid has its own heading "All · N" (CAP-115) |
| 2 | Scan (tab, full-screen) | camera with circular guide; single / batch; library; "Enter manually" |
| 3 | AI review | pre-filled form, unsure fields highlighted; save / underside photo / ask again. **¿Ya la tienes?** (ADR-014): when the response has `similar`, a banner above the form with one tile per candidate (photo, "Brand · Variant", location code or "sin ubicación", `Nº 0042`, or the short ID = last 6 of the ULID for a cap without a number (v0.10); tap → Detail sheet); **Es esta** → #4 for that cap; **Es otra** → hide the banner, save as usual. Same banner after "Identify with AI" in #5 |
| 4 | Already in collection | warning, side-by-side photos (the existing one with its `Nº 0042` (short ID if it has none), its location code and "Fila · Columna", ADR-014 §4, ADR-016), opt-in field diff; update / variant / discard |
| 5 | Manual entry | empty form, AI brand suggestions, "save flagged needs review". **Identify with AI** (2026-11-28, CAP-129): once a top photo is attached (crop-checked, ADR-010), a button runs the same check as Scan on that photo: dHash first → near-match opens Already in collection (Back returns to the form, values kept) with no AI call; otherwise the AI fills **only the empty fields**, marked as in AI review, and Save uses `source = bedrock:<model>`. Typed values are never overwritten. One call per photo: the button is disabled until the photo changes |
| 6 | Cap detail | photos, **`Nº 0042` under the title** (§ Catalogue number), chips, quantity/forTrade, fields, variants, history, location (**¿Dónde está?** with row and column, § Catalogue number) |
| 7 | Album sheet | 6 × 7 grid mirroring the physical sheet; move / swap / sheet photo check; print |
| 8 | A4 pocket inserts | print template with calibration square and reverse-side sample. "What to print" has three checkboxes, any combination (at least one): **Discs** (under the cap, double-sided) · **Inside labels Ø 25 mm** (go inside the cap; physical-link.md § Inside labels) · **Sheet index**. The preview counts each; the paper hint follows the choice (160 g double-sided for discs; plain paper single-sided for labels only) |
| 9 | Import (was "Exchange"; renamed 2026-11-28, ADR-012 §6) | **One cap:** download a request bundle (photo + JSON) for an external AI, upload its answer, pending list. **Several caps:** § Multi-import. Backup export/import |
| 10 | About ("Acerca de"; 2026-11-30, CAP-140) | § About and credits |
| — | Wishlist, Stats, Settings | phase 2 / simple lists |

## Navigation logic
- Bottom tab bar: **Collection · Scan · Wishlist · Stats** (Albums, Import, Settings and **About** behind "⋯" on
  Collection, in that order; About added 2026-11-30, CAP-140).
- Capture flow (2 → 3/4/5 → 6) runs as a full-screen modal over the tabs.
  Retake / Cancel on 3/4/5 → Scan; Cancel on Scan → where the user came from (Collection, or the album sheet for a
  pocket scan; ADR-010 §3); Discard → Collection; Save → new cap's Detail.
- Single capture (ADR-010 §2): after the shot, pick or upload, a **crop check** shows the photo with one circle placed
  by the detector (drag / resize as in Tray adjust) → **Use photo** → underside? (same check) → analyse.
- "⋯" and sort menus close on a tap outside them or on Escape.
- Edit from Detail reuses the review form (mode `edit`).
- Album sheet: tap pocket → Detail; tap empty pocket → Scan pre-assigned to that pocket.
- Exchange: reached from Collection ⋯, from Review/Manual ("Export for external AI") and from
  Detail ⋯ ("Ask external AI"); "Continue to review" → screen 3 or 4 with `source = external:<provider>`.
- Batch mode (ADR-009, § Batch mode below): progress strip "4 of 11"; each cap goes through 3/4/5 in turn.
- Mac/web: identical bundle; Scan becomes "Upload photo"; Exchange gets a drag-and-drop zone;
  bulk edit and export live here.

## Sign-in (ADR-011, 2026-11-27)
- **Web:** "Sign in with Apple" and "Sign in with Google" (Google Identity Services button), stacked, same width.
- **Android:** "Sign in with Google" only (Credential Manager bottom sheet). **iOS:** Apple only, as before.
- Refused (403): the screen shows the provider, the `sub` to add (`allowed-apple-subs` or `google-identities`) and,
  when the provider sent one, the e-mail to add to `account-emails` (ADR-013), each with a copy button.
- Apple asks for the e-mail (ADR-013 §3): the first sign-in after the change shows Apple's "Share / Hide my e-mail"
  choice once; the app adds no screen of its own.
- Android hardware back: back through the navigation stack; on the Collection it leaves the app.
- **Credit footer** (CAP-140): § About and credits.

## About and credits (decided 2026-11-30, CAP-140)
NaevaTec is a registered trademark of Tikal Technologies, S.L. The app credits it in two places. The logo files are in
`design/brand/` (`naevatec-logo-horizontal.png`, `naevatec-logo-stacked.png`, transparent PNG); use them as they are:
never recoloured, stretched or redrawn, and always on the light ground `#FAFAF7`.

**Sign-in, footer:** at the bottom of the sign-in screen, centred, above the safe area and below every sign-in button
and message: a muted, small "by" and the **horizontal** logo, about 140 px wide (alt "NaevaTec"). It is not a link,
and it never pushes the sign-in buttons off a small screen (iPhone SE height: it sits below them, scrolling if needed).

**About (#10)**, from Collection ⋯ → "Acerca de" / "About". A plain scrolling screen with Back, top to bottom:
1. The app mark (`mark-on-light.svg`) and **CapCollector**.
2. **Version** line: `Versión <version> (<commit>, <build date>)`:
   - `<version>` is the app's version (`app/package.json`), `<commit>` the short git commit of the build and
     `<build date>` the build day, all injected at build time; a missing commit is left out with its comma.
   - On iOS and Android a second line gives the native app's version and build
     (`App iOS 1.2 (7)` / `App Android 1.2 (7)`), because the installed binary can be older than the web bundle.
   - A tap on either line copies it (toast "Copiado"), for bug reports.
3. **"Powered by"** and the **stacked** logo, about 200 px wide (alt "NaevaTec"). The logo is a link to
   `https://www.naeva.com` (the owner, 2026-11-30), opened in the system browser through the `platform/` adapter, never
   inside the app's WebView.
4. The legal line, muted: "NaevaTec es una marca registrada de Tikal Technologies, S.L." / "NaevaTec is a registered
   trademark of Tikal Technologies, S.L.".
5. "© 2026 Naevatec (Tikal Technologies S.L.) · Licencia MIT" / "· MIT licence", as in `LICENSE`.

Settings keeps its version row (CAP-21); it shows the same version line and opens About on tap. Nothing here calls the
API, and About works offline.

## Language (CAP-95)
- Settings → **Language**: Español (default) · English. Applies immediately, without reloading the page or the app.

## Batch mode (ADR-009, decided 2026-11-21)
- **Entry:** Scan has a **Single · Batch** switch (remembered per device). On Mac/web it reads "Upload tray photo".
  Batch shows a one-line hint over the camera: "Plain dark background · caps face up · a finger's width apart · up to 30".
- **2b Tray adjust** (after the shot or pick): the photo fills the screen with one numbered circle per detected cap,
  in reading order (rows top → bottom, left → right). Uncertain detections are drawn dashed.
  - Tap a circle to select it. Selected: drag to move, corner handle or slider to resize, "Remove".
  - Tap an empty spot to add a circle there at the median size.
  - The header counts caps ("11 caps"). Buttons: **Retake** and **Start (11)**, plus a toggle
    "Propose next free pocket" (off by default: caps are saved without a location, for § Initial layout).
  - Zero caps found → "No caps found. Use a plain, dark background and spread them out", with Retake and Add by hand.
- **Batch run:** screens 3/4/5 as in a single capture, with a strip on top: "4 of 11", a thumbnail row (done ✓,
  current, waiting, skipped), and **Skip** (keep for later) and **Stop**. After Save/Update/Discard the next cap
  opens directly; Detail is not shown in between.
- **Resume:** while a batch is unfinished, Scan and Collection show a banner "Batch: 4 of 11 — Continue · Abandon".
  Abandon asks for confirmation; saved caps stay saved.
- **After each Save** (v0.10, ADR-016): a toast "Guardada · Nº 0042" for 4 s, so the owner can write the number on
  the cap before the next one opens.
- **Summary** at the end: added n · already in collection n (updated / discarded) · manual n · skipped n
  (with "Review skipped"), with the list of saved caps and their numbers (`Nº 0042 · Brand · Variant`), plus a button **Plan albums** (§ Initial layout) when there are caps without a location.

## Multi-import (ADR-012, decided 2026-11-28)
The UI says **Import / Importar**, never "Exchange / Intercambio". The route `/exchange` and the code names stay.
Import has two sections: **Una chapa** (the exchange flow of ADR-007) and **Varias chapas**.
- **Step 1, ask:**
  - The prompt is in a read-only box with **Copiar prompt**, in the UI language (`multiImportInstructions`).
  - The empty template has **Copiar plantilla** (`MULTI_IMPORT_TEMPLATE`).
  - A **photo format** card: "Chapas boca arriba · fondo liso de color contrastado · separadas un dedo · foto
    desde arriba llenando el encuadre · luz uniforme sin sombras duras · hasta 50".
  - One line: "Pega el prompt y la plantilla en tu IA, adjunta la foto y pídele el zip."
- **Step 2, upload:** a drop zone (web) or **Elegir zip** (iOS/Android). Loose images and JSONs are accepted too.
  While it runs: "Importando 3 de 6", with Cancel (which stops after the current cap; saved caps stay).
- **Step 3, summary**, on the same screen:
  - the counts **Importadas · Ya en la colección · Repetidas en el zip · Posibles duplicados · Con errores**;
  - one row per file: thumbnail, `Nº 0042` for a saved cap (v0.10), "Brand · Variant" (or the file name), a status
    chip, a link to the cap when there is one, and the reason when it failed;
  - buttons: **Ver por revisar** (Collection with the "Por revisar" chip on), **Reintentar fallidas** and
    **Importar otro zip**.

## Catalogue number (ADR-016, decided 2026-12-13)
Every cap has a catalogue number, `Nº 0042` (es) / `No. 0042` (en), from `formatCatalogNo`. The owner writes it on the
physical cap. A cap created before the backfill may lack one; then the number is simply not shown (the short ID stands
in only in the "¿Ya la tienes?" tiles and #4).
- **Detail (#6):** under the title, large and monospaced: `Nº 0042`. A tap copies "0042" (toast "Copiado").
- **¿Dónde está? (#6):** the row shows the code in bold, and under it "Álbum A · Hoja 3 · Fila 3 · Columna 5"
  (`pocketPosition` with that album's `cols`). A box or frame reads "Caja B" / "Marco B". Without a location: "No está
  en un álbum", as today.
- **Collection tiles (#1):** `Nº 0042` small, in a corner of the tile.
- **Search (#1):** a number in the search box (`42`, `0042`, `#42`, `Nº 42`) finds that cap (API `q`, ADR-016 §3).
  The search placeholder says so: "Marca, texto, A·3·17 o Nº".
- **Sort (#1):** a new option «Nº catálogo» (`sort=catalog`).
- **Batch and multi-import:** § Batch mode (toast after each save, numbers in the summary) and § Multi-import (number
  per saved row).
- **Print:** physical-link.md (inside labels, discs, sheet index).

## Paste from another AI (ADR-015, decided 2026-11-29)
- In the cap form (Edit, Manual entry, AI review), next to the fields: **Pegar texto de otra IA**. A sheet opens with a
  textarea (max 4000 characters, mojibake repaired on paste) and **Analizar**.
- The answer becomes a list of **tickable suggestions**, one per field (current value → suggested value) plus a notes
  suggestion. Empty fields are pre-ticked; a field that already has a different value is unticked. **Aplicar** fills
  the form; nothing is saved until Save. In Edit, the PATCH carries `source = external:pasted`.
- 503 → "La IA no está disponible ahora"; the form is untouched.

## Visual system (proposal)
- Ground `#FAFAF7`, ink `#1B1A17`, accent copper `#B8651B`, muted `#5C5A55`, line `#DEDBD2`.
- Display: Space Grotesk 700; body: DM Sans. Caps always drawn as circles; pockets as dark squares.
- Touch targets ≥ 44 px; primary action is a full-width dark button at the bottom.
