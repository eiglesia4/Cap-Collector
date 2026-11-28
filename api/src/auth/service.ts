// POST /auth/apple, POST /auth/google (CAP-108, ADR-011) and POST /auth/refresh (CAP-19, openapi.yaml § auth, ADR-008 §4). Rejections are logged as reason
// codes only: never the identity token, the refresh token, the session secret, the Apple/Google `sub` or the e-mail
// (CLAUDE.md: no secrets or personal data in logs).
//
// Resolving the uid (ADR-013 §2): the explicit sub map of the provider wins (allowed-apple-subs, google-identities);
// otherwise a verified e-mail listed in account-emails; otherwise 403 naming the provider, the sub and the e-mail.
import type { JWTVerifyGetKey } from 'jose';
import type { AppleSignInRequest, GoogleSignInRequest, RefreshRequest } from '@capcollector/shared';

import { Forbidden, Unauthorized } from '../lib/errors.js';
import type { RefreshTokenRepository } from '../lib/repo/types.js';
import { type AppleIdentity, AppleTokenError, verifyAppleIdentity } from './apple.js';
import {
  accountEmails,
  allowedAppleSubs,
  allowedUids,
  appleClientIds,
  googleClientIds,
  googleIdentities,
  normaliseEmail,
  sessionSecret,
} from './config.js';
import { type GoogleIdentity, type GoogleKeys, GoogleTokenError, verifyGoogleIdentity } from './google.js';
import { type Session, rotateSession, startSession } from './session.js';

export interface AuthDeps {
  refreshTokens: RefreshTokenRepository;
  env?: NodeJS.ProcessEnv;
  getKey?: JWTVerifyGetKey;
  googleKeys?: GoogleKeys;
  clock?: () => number;
}

const warn = (event: string, reason: string) => console.warn(JSON.stringify({ level: 'warn', event, reason }));

/**
 * The uid for a verified identity, or a 403. `bySub` is the provider's explicit map (it wins); `email` is passed only
 * when verified. The 403 detail goes to the caller, who just proved they own the sub and the e-mail (ADR-013 §5); the
 * log keeps the reason code only.
 */
function resolveUid(
  provider: { name: 'Apple' | 'Google'; event: string; subSetting: string },
  identity: { sub: string; email?: string | undefined },
  bySub: (sub: string) => string | undefined,
  emails: ReadonlyMap<string, string>,
): string {
  const fromSub = bySub(identity.sub);
  if (fromSub) return fromSub;
  const fromEmail = identity.email ? emails.get(normaliseEmail(identity.email)) : undefined;
  if (fromEmail) return fromEmail;
  warn(provider.event, identity.email ? 'email-not-mapped' : 'sub-not-allowed');
  const who = identity.email ? `sub ${identity.sub}, email ${identity.email}` : `sub ${identity.sub}`;
  throw new Forbidden(
    `This ${provider.name} account is not mapped (${who}): add it to ${provider.subSetting} or account-emails`,
  );
}

export async function signInWithApple(body: AppleSignInRequest, deps: AuthDeps): Promise<Session> {
  const env = deps.env ?? process.env;
  const clientIds = appleClientIds(env);
  const allowed = allowedAppleSubs(env);
  const emails = accountEmails(env);
  const secret = sessionSecret(env);
  let identity: AppleIdentity;
  try {
    identity = await verifyAppleIdentity(body, {
      clientIds,
      ...(deps.getKey ? { getKey: deps.getKey } : {}),
      ...(deps.clock ? { currentDate: new Date(deps.clock()) } : {}),
    });
  } catch (e) {
    if (!(e instanceof AppleTokenError)) throw e;
    warn('auth.apple.rejected', e.reason);
    throw new Unauthorized('Apple identity token rejected');
  }
  const uid = resolveUid(
    { name: 'Apple', event: 'auth.apple.rejected', subSetting: 'allowed-apple-subs' },
    // An unverified Apple e-mail is never matched (ADR-013 §2.1) nor echoed.
    { sub: identity.sub, ...(identity.emailVerified && identity.email ? { email: identity.email } : {}) },
    (sub) => (allowed.has(sub) ? sub : undefined),
    emails,
  );
  return startSession(uid, { refreshTokens: deps.refreshTokens, secret, ...(deps.clock ? { clock: deps.clock } : {}) });
}

export async function signInWithGoogle(body: GoogleSignInRequest, deps: AuthDeps): Promise<Session> {
  const env = deps.env ?? process.env;
  const clientIds = googleClientIds(env);
  const identities = googleIdentities(env);
  const emails = accountEmails(env);
  const secret = sessionSecret(env);
  let identity: GoogleIdentity;
  try {
    identity = await verifyGoogleIdentity(body, {
      clientIds,
      ...(deps.googleKeys ? { keys: deps.googleKeys } : {}),
      ...(deps.clock ? { currentDate: new Date(deps.clock()) } : {}),
    });
  } catch (e) {
    if (!(e instanceof GoogleTokenError)) throw e;
    warn('auth.google.rejected', e.reason);
    throw new Unauthorized('Google ID token rejected');
  }
  // openapi /auth/google 403: the sub and the e-mail go back to the caller (so the owner can map one), never to the logs.
  const uid = resolveUid(
    { name: 'Google', event: 'auth.google.rejected', subSetting: 'google-identities' },
    identity,
    (sub) => identities.get(sub),
    emails,
  );
  return startSession(uid, { refreshTokens: deps.refreshTokens, secret, ...(deps.clock ? { clock: deps.clock } : {}) });
}

export async function refreshSession(body: RefreshRequest, deps: AuthDeps): Promise<Session> {
  const env = deps.env ?? process.env;
  const allowed = allowedUids(env);
  const r = await rotateSession(body.refreshToken, {
    refreshTokens: deps.refreshTokens,
    secret: sessionSecret(env),
    isAllowed: (uid) => allowed.has(uid),
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
  if (!r) {
    warn('auth.refresh.rejected', 'invalid-or-reused');
    throw new Unauthorized('Refresh token invalid or revoked');
  }
  return r.session;
}
