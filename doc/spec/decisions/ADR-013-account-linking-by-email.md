# ADR-013: One user across providers by verified e-mail (`account-emails`)

- **Status:** Accepted
- **Date:** 2026-11-28

## Context
The user id (`uid`, `USER#<uid>`) is the owner's Apple `sub` (ADR-008). Since ADR-011, a Google sign-in reaches the
same collection only when its Google `sub` is mapped by hand in `google-identities`. The owner has to read that `sub`
from a 403, copy it and redeploy.

The owner (2026-11-28): if the iCloud account and the Google account have the same e-mail, they must be the same
user. Today Apple sends no e-mail: CAP-65 requests no scopes, so the Apple sheet asks nothing. Google always sends a
verified e-mail (ADR-011 §1 already checks `email_verified`).

## Decision
1. **A new setting, `account-emails`:** comma-separated `email=uid` pairs, e.g. `owner@gmail.com=<Apple sub>`.
   - E-mails are compared trimmed and lower-cased.
   - `unset` or empty means no pairs.
   - An e-mail may appear only once; a uid may appear under several e-mails.
   - Like the other auth settings, it lives in SSM under `/cap/<inst>/<stage>/` and is filled by the owner. The API
     reads it as `CAP_ACCOUNT_EMAILS` and treats it as **optional**: a stack without it behaves as before.
2. **Resolving the uid at sign-in.** The first rule that matches wins:
   1. **Apple:**
      - `sub` ∈ `allowed-apple-subs` → uid = `sub`, as today;
      - otherwise, the token's `email` is in `account-emails` and `email_verified` is true → that uid.
   2. **Google:**
      - `sub` ∈ `google-identities` → the mapped uid, as today;
      - otherwise, `email` (always verified, ADR-011) is in `account-emails` → that uid.
   3. **Otherwise:** 403. The Problem detail names the provider, the `sub` and, when the token carries one, the
      `email`, so the owner can add either one.

   The explicit `sub` maps stay and win; nothing that works today changes.
3. **Apple sends the e-mail:** the app requests the `email` scope. That means `requestedScopes = [.email]` in the
   native plugin and `scope: 'email'` in the web popup.
   - Apple then puts `email`, `email_verified` and `is_private_email` in every identity token of a user who
     consented.
   - Consent is asked **once per Apple ID and app**. A user who already signed in without the scope must revoke the
     app (iPhone: Settings → name → Sign in with Apple → CapCollector → Stop using) and sign in again, choosing
     **Share My Email**.
   - A private relay address (`…@privaterelay.appleid.com`) is matched like any other e-mail. It only joins accounts
     if the owner lists it.
   - If the web popup refuses the scope, the web keeps signing in by `sub`. That is a SPEC-GAP for the app story to
     report, not a blocker.
4. **`/auth/refresh`:** the set of uids allowed to hold a session also includes the values of `account-emails`.
5. **Privacy:**
   - **Storage:** e-mails are never stored. DynamoDB has no new item and `data-model.md` is unchanged.
   - **Logs:** e-mails never appear in logs (CONVENTIONS: personal data out of logs). A refusal logs
     `email-not-mapped`, without the address.
   - **Response:** the e-mail goes back only in the 403 body, to the person who just proved they own it.

## Consequences
- The owner writes one line, his e-mail mapped to his uid, and both Apple and Google open the same collection. He no
  longer has to copy a Google `sub` out of a 403.
- The Apple sheet asks about the e-mail once more, the first time after revoking. After that it asks nothing again.
- Trusting a verified e-mail from Apple or Google is the same trust as `email_verified` in ADR-011. The allow-list
  still decides who gets in: an e-mail that is not in `account-emails` opens nothing.
- No contract shape changes: the request and response schemas are the same, and only the 403 detail text and the
  OpenAPI descriptions change.
- No new route, so the stack order of CAP-107…109 isn't needed. The API story works with the setting absent, and the
  infra story adds it.
