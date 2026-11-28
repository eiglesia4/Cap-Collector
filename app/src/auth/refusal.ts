// What a refused sign-in (403) gives the owner to add on the server (CAP-128; ADR-013 §2.3; SCREENS.md § Sign-in):
// the provider's `sub` (for `allowed-apple-subs` / `google-identities`) and, when there is one, the e-mail (for
// `account-emails`, as `email=<uid>`). The API's Problem detail names both since ADR-013; it is read tolerantly, and
// the identity token's own claims fill whatever the detail doesn't name (the token is decoded, never trusted: the API
// is the judge). With neither, the raw detail is kept so the screen can still show something useful.
import { ProblemError } from '../api/errors.js';
import { idTokenClaims } from './apple-sub.js';

export interface Refusal {
  readonly sub?: string;
  readonly email?: string;
  /** The API's detail, only when no sub or e-mail could be read from it or the token. */
  readonly detail?: string;
}

const SUB = /\bsub\b[\s:=]*([A-Za-z0-9._|-]{3,})/i;
const EMAIL = /([^\s(),;:<>"'`]+@[^\s(),;:<>"'`]+\.[A-Za-z]{2,})/;

/** The sub and e-mail a 403 names, read from its detail and then from the identity token. */
export function refusalFrom(error: unknown, idToken: string | null): Refusal {
  const detail = error instanceof ProblemError ? (error.problem.detail ?? undefined) : undefined;
  const claims = idToken !== null ? idTokenClaims(idToken) : {};
  const sub = (detail !== undefined ? SUB.exec(detail)?.[1] : undefined) ?? claims.sub;
  const email = (detail !== undefined ? EMAIL.exec(detail)?.[1] : undefined) ?? claims.email;
  if (sub === undefined && email === undefined) return detail ? { detail } : {};
  return { ...(sub !== undefined ? { sub } : {}), ...(email !== undefined ? { email } : {}) };
}
