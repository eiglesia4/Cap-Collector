# ADR-014: "Do you already have it?" — similar caps returned with every non-duplicate scan

- **Status:** Accepted
- **Date:** 2026-11-29

## Context
The owner scanned a Daura cap he already had, and it was saved as a second cap (2026-11-29):

- **The existing cap** is "DAURA · Sin gluten". Its variant came from the owner, not from print.
- **The new scan's dHash** was over the threshold. The two photos had different light, and one came from the
  multi-import cut-out style.
- **The new AI answer** had brand "DAURA" and no variant. The step-3 check of ADR-004 requires the same normalised
  brand **and** variant, so it found nothing.
- **The result** was `identified`, a normal AI review, and a duplicate cap.

The exact checks are right to be strict, because they turn a scan into "Already in collection". What is missing is a
softer signal: "these look like caps you have". The owner can then decide in one tap, and he wants to see which cap
it is ("su ID o algo similar").

## Decision
1. **`AnalyseResponse.similar`:** an **optional** array (absent means none, so existing producers and consumers stay valid) of up to **3** `SimilarCap { capId, by, hammingDistance,
   matchingFields }`.
   The server fills it whenever the outcome is **not** `duplicate`:
   - **`by: 'brand'`:** a live cap of the user with the same normalised brand and **any** variant, empty included.
     This runs after identification, on the AI's brand.
   - **`by: 'dhash'`:** a live cap whose distance to the scan is over the threshold and at most **2 × threshold**
     (20 by default). This also runs for `unidentified`.
   - **Order (the owner, 2026-11-29: "if several fields match, show it and ask me"):** each candidate gets a score,
     the number of **other** identifying fields that also match the AI's answer. The fields are variant, producer,
     country, type, year and `textOnCap`; text is compared normalised, as GSI2 does, and empty never matches.
     Candidates are sorted by:
     - found by both rules;
     - then by score, descending;
     - then by distance, ascending.

     A brand-only candidate with score 0 is still listed, because a brand alone is reason enough to ask. A cap
     appears only once. A re-identified cap (`req.capId`) is excluded, as in step 1.
   - **`hammingDistance`:** the distance to that cap, or 64 when it has no stored hash.
   - **Cost:** no extra AI call. It is one more GSI2 query by brand, which step 3 already runs, plus the hash list
     that step 1 already loads.
2. **The exact `duplicate` outcomes don't change:** dHash ≤ threshold, or the same brand **and** variant.
3. **AI review (#3), and Manual entry after "Identify with AI" (CAP-129/130):**
   - With `similar` non-empty, a banner sits above the form: **"¿Ya la tienes?"**, with one tile per candidate.
   - Each tile shows the photo, "Brand · Variant", the location code (`A·3·17`, or "sin ubicación") and the short
     ID, the last 6 characters of the ULID.
   - Tapping a tile opens its Detail in a sheet.
   - **Es esta** goes to **Already in collection** (#4) for that cap, as a `duplicate` would. There the owner can
     update it with ticks, or save as a variant.
   - **Es otra** closes the banner, and Save works as usual.
4. **Already in collection (#4)** shows the matched cap's location code and short ID next to its photo, so "which
   one do I have" is answered on screen.
5. **Batch and multi-import** are not in this ADR's first story. Batch reuses the AI review screen, so it gets the
   banner for free. Multi-import keeps its brand + variant flag (ADR-012); widening it can come later.
6. **The Scan item** is unchanged; only the response carries `similar`.

7. **Unknown brands never match** (the owner, 2026-11-29: a Tónica Bliss that the external AI could not read was
   skipped as "already in collection" because another unreadable cap was also stored as "Unknown"). `isUnknownBrand`
   in `shared` (empty, "Unknown", "Desconocida/o", "N/A", "?", "none", "Sin marca", after `normaliseBrand`) is
   checked by **every** brand comparison: the step-3 duplicate check (ADR-004), the `known` brand of a request, the
   multi-import "possible duplicate" flag (ADR-012) and the `similar` brand rule above. Such caps can still match by
   dHash, which looks at the picture, not the name. Clients don't send an unknown brand as `known`.

## Consequences
- The owner's case now shows "¿Ya la tienes? DAURA · Sin gluten · sin ubicación · …7KQ2", and one tap avoids the
  duplicate.
- Brands with many variants (e.g. 10 Mahou caps) show the 3 closest by image, which is the most useful order.
- Nothing is blocked automatically. A real new variant is still one tap away ("Es otra").
- The exact duplicate rule stays strict, so false "Already in collection" screens don't increase.
