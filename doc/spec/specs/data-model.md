# Data model (DynamoDB single table)

**Status:** Agreed (2026-10-31, CAP-12; v0.2 additions 2026-11-02, CAP-26) — keys are built only by `shared/src/keys.ts`; a key written any other way is a contract violation.

One table, on-demand capacity, PITR on, TTL attribute `ttl`. Attribute names: `pk`, `sk`, `gsi1pk`, `gsi1sk`, `gsi2pk`, `gsi2sk`, `ttl`.

## Items

| Entity | PK | SK | Notes |
|---|---|---|---|
| Cap | `USER#<uid>` | `CAP#<capId>` | all fields of `Cap` (ADR-006); tombstone = `deletedAt` present |
| Cap history | `CAP#<capId>` | `HIST#<ts>` | append-only; `ts` = ISO instant, newest last |
| Scan | `USER#<uid>` | `SCAN#<ts>#<scanId>` | outcome, dhash, threshold, aiCalled, model, tokens, cost |
| Exchange request | `USER#<uid>` | `EXCHANGE#<requestId>` | status waiting/answered/reviewed/expired; `ttl` = created + 30 d |
| Album | `USER#<uid>` | `ALBUM#<albumId>` | letter, name, kind, sheets, cols, rows, pocketMm, pitchMm |
| Refresh token | `USER#<uid>` | `REFRESH#<sha256(token)>` | hashed only; `ttl` = issued + 90 d; rotated on every `/auth/refresh` (v0.2, CAP-19) |
| Pocket lock | `USER#<uid>` | `LOCK#<albumId>#<sheet>#<pocket>` | occupancy marker written in the cap's transaction (one cap per pocket) |
| Wishlist item | `USER#<uid>` | `WISH#<id>` | V4 |
| Catalogue counter | `USER#<uid>` | `COUNTER#catalog` | `last` = the highest catalogue number handed out (v0.10, ADR-016 §2); `UpdateItem ADD last :1` on every `POST /caps` |

`uid` = Apple `sub` of the single allowed user. A cap with an `album` location stores `location.albumId` (server-filled from the letter, v0.2) because GSI1 and `LOCK#` keys take the album id, not the letter. Listing a user's caps = `Query pk = USER#<uid>, begins_with(sk, 'CAP#')`; same prefix pattern for scans, exchange requests and albums.

## Indexes

| Index | PK | SK | Purpose | Projection |
|---|---|---|---|---|
| `GSI1` location | `LOC#<albumId>#<sheet>` | `POCKET#<nn>` (2-digit zero-padded) | sheet view in one query; `next-free` by walking sheets | keys + `capId`, `brand`, `variant`, `images`, `status`, `deletedAt` |
| `GSI2` brand | `BRAND#<normalisedBrand>` | `VAR#<normalisedVariant|_>#CAP#<capId>` | variants of a brand; name-based duplicate check (ADR-004 step 3) | same |

`normaliseBrand` = NFD, strip accents, lower-case, keep `[a-z0-9]` only (`"Estrella Galicia 1906"` → `estrellagalicia1906`). GSI attributes are written only for caps with a location (GSI1) and for every live cap (GSI2); a tombstoned cap has its GSI attributes removed so pockets free up.

## dHash comparison

Not an index: `Query pk = USER#<uid>, begins_with(sk,'CAP#')` with a projection of `capId, dhash, dhashUnderside` and compare in Lambda memory (a few thousand 64-bit values is trivial). Move to a prefix-bucketed GSI only past ~20k caps.

## Invariants enforced by the API

- One cap per pocket: writing a `location` of kind `album` is a transaction that conditionally puts a `LOCK#<albumId>#<sheet>#<pocket>` marker item (`pk = USER#<uid>`, `sk = LOCK#…`, `capId`) — conflict → 409. Moves and swaps update the markers in the same transaction.
- Every write to a cap appends a `HIST#` item in the same transaction.
- `forTrade ≤ quantity`; `variantOf ≠ capId` (also in the zod schema).
- Catalogue number (v0.10, ADR-016): `POST /caps` takes `catalogNo` from the counter **before** the cap's transaction, so a failed create leaves a gap; a number is never reused, a tombstoned cap keeps its own. `PATCH` never changes it. The one-off backfill (`backfill:catalog`) numbers caps without one in `createdAt`, `capId` order, starting after the counter, and writes each cap, its `HIST#` entry (`source: system`) and the counter in one transaction.

## Enums

Status: `complete | needsReview | unidentified`. Location kind: `album | box | frame`.
`source` on cap/history: `manual | import | system | bedrock:<modelId> | external:<provider>` (`system`, v0.10: changes the system makes on its own, e.g. the catalogue-number backfill).
Exchange status: `waiting | answered | reviewed | expired`. Scan outcome: `duplicate | identified | unidentified`.
