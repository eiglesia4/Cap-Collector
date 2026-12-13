# ADR-016: A catalogue number per cap, and the pocket's row and column

- **Status:** Accepted
- **Date:** 2026-12-13

## Context
The owner scans his caps long before the album layout exists (batch mode, multi-import). He wants an ID he can write
on each physical cap right after scanning, so he can find the cap later and match it to its record. He also wants
that ID on the cap's detail page.

Today the only ID is the ULID `capId`. Its short form, the last 6 characters (ADR-014 §3), is hard to write by hand
on a cap: six mixed letters and digits. It only appears in the "¿Ya la tienes?" banner and on Already in collection,
and it cannot be searched.

He also asked for "¿Dónde está?" to say where the cap is in plain terms: album, sheet, row and column. Today it shows
only the code `A·3·17`, so he has to count pockets himself.

## Decision
1. **`Cap.catalogNo`:** a positive integer, sequential per user, assigned by the server when a cap is created. It is
   shown as `Nº 0042` (es) / `No. 0042` (en): `formatCatalogNo` pads to 4 digits, and numbers above 9999 are shown
   unpadded.
   - **Every create path** gets one, because they all go through `POST /caps`: AI review, manual entry, batch, single
     import, multi-import, and "save as variant".
   - **Never reused,** like `capId`. A deleted (tombstoned) cap keeps its number, and the next cap takes the next one.
     Gaps are allowed: a create that fails after taking a number leaves a gap.
   - **Server-owned:** not in `CapInput`. `CapPatch` rejects it with 422, as it rejects `location`.
   - **Optional in the schema,** because caps created before the backfill (§4) lack one until it runs. New caps always
     have it.
2. **Counter item:** `pk = USER#<uid>`, `sk = COUNTER#catalog`, attribute `last` (number).
   - `POST /caps` takes a number with `UpdateItem ADD last :1`, `ReturnValues = UPDATED_NEW`, before the cap's
     transaction.
   - This is one extra write per create. It stays serverless, with no new key pattern on the indexes.
3. **Search and sort:**
   - **Search by number:** a `q` that `parseCatalogQuery` reads as a number (`42`, `0042`, `#42`, `Nº 42`, `No. 42`)
     matches **only** the cap with that `catalogNo`, live or not, as `includeDeleted` says. It is not also run as free
     text.
   - **Sort:** `sort=catalog` orders by number ascending, with caps without a number last.
4. **Backfill of existing caps:** a one-off, idempotent API script (`npm run backfill:catalog -w @capcollector/api`,
   with `--dry-run` first).
   - **Who runs it:** Edu, with his AWS profile, right after deploying the API story. Agents never touch the cloud.
   - **What it numbers:** caps without a `catalogNo`, tombstoned included, in `createdAt` order and then by `capId`,
     starting after the counter's current value. If caps were created between the deploy and the run, numbers stay
     unique, just not fully chronological.
   - **What it writes, per cap, in one transaction:** `catalogNo` and a `HIST#` item (`action: updated`, change
     `catalogNo` from none to n, `source: system`), plus the counter update.
   - **`system`** is a new `Source` value, for changes the system makes without a user action or an AI.
5. **Pocket position:** `pocketPosition(pocket, cols)` in `shared` → `{ row, col }`, 1-based and row-major
   (physical-link.md § Location code), using the album's `cols`.
   - **"¿Dónde está?"** shows the code and the line "Álbum A · Hoja 3 · Fila 3 · Columna 5".
   - **Box and frame locations** show only "Caja B" / "Marco B".
6. **Where the number appears:** SCREENS.md § Catalogue number, and physical-link.md for print. The short ID stays
   only as a fallback for a cap without a number.

## Consequences
- The owner writes `0042` on the cap while scanning. Typing `42` in the search finds it, and the detail page shows
  `Nº 0042` and where the cap is.
- One extra DynamoDB write per create: negligible cost.
- Numbers are per user. With one user, they are effectively the collection's numbers.
- Changing the contract (v0.10) and the data model means three implementation stories:
  - CAP-148 (api): assignment, search, sort and the backfill script;
  - CAP-149 (app): detail, tiles, summaries and "¿Dónde está?";
  - CAP-150 (app print): the inside labels, the discs and the sheet index.
