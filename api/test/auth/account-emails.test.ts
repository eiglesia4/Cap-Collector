// One user across Apple and Google by verified e-mail (CAP-126, ADR-013): the account-emails setting, uid resolution
// after the explicit sub maps, the 403 detail, refresh for an e-mail-mapped uid and the e-mail kept out of the logs.
// Local RSA keys stand in for Apple and Google: no network.
import { type JWTVerifyGetKey, SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { APPLE_ISSUER, verifyAppleIdentity } from '../../src/auth/apple.js';
import { accountEmails, allowedUids } from '../../src/auth/config.js';
import { type GoogleKeys, setGoogleKeys } from '../../src/auth/google.js';
import { refreshSession, signInWithApple, signInWithGoogle } from '../../src/auth/service.js';
import { verifyAccessToken } from '../../src/auth/session.js';
import { handler as googleH } from '../../src/handlers/auth-google.js';
import { setRepositories } from '../../src/lib/repo/index.js';
import { createMemoryRepositories } from '../../src/lib/repo/memory.js';
import type { Repositories } from '../../src/lib/repo/types.js';
import { apiEvent } from '../support/fixtures.js';
import { AUTH_ENV, BUNDLE_ID, EDU_SUB, SESSION_SECRET, STRANGER_SUB, VERIFIER, nonceB64 } from './support.js';

const WEB_CLIENT = '1234-web.apps.googleusercontent.com';
const GOOGLE_SUB = '109876543210987654321';
const MAPPED_GOOGLE_SUB = '100000000000000000001';
const OWNER_EMAIL = 'owner.secret@example.invalid';
const OTHER_EMAIL = 'stranger.secret@example.invalid';
const EMAIL_ONLY_UID = 'uid-only-in-account-emails';

const ENV = {
  ...AUTH_ENV,
  CAP_GOOGLE_CLIENT_IDS: WEB_CLIENT,
  CAP_GOOGLE_IDENTITIES: `${MAPPED_GOOGLE_SUB}=mapped-google-uid`,
  // Upper case and blanks on purpose: the token's e-mail is compared normalised.
  CAP_ACCOUNT_EMAILS: ` ${OWNER_EMAIL.toUpperCase()} = ${EDU_SUB} `,
};

type Pair = Awaited<ReturnType<typeof generateKeyPair>>;
let apple: Pair;
let google: Pair;
let appleGetKey: JWTVerifyGetKey;
let googleKeys: GoogleKeys;
let repos: Repositories;
const secret = new TextEncoder().encode(SESSION_SECRET);
const saved = { ...process.env };

beforeAll(async () => {
  apple = await generateKeyPair('RS256');
  google = await generateKeyPair('RS256');
  appleGetKey = createLocalJWKSet({ keys: [{ ...(await exportJWK(apple.publicKey)), kid: 'a', alg: 'RS256' }] });
  const gjwk = { ...(await exportJWK(google.publicKey)), kid: 'g', alg: 'RS256' };
  googleKeys = { key: async (kid) => (kid === 'g' ? (gjwk as never) : undefined) };
});
beforeEach(() => {
  repos = createMemoryRepositories();
  setRepositories(repos);
  Object.assign(process.env, ENV);
  setGoogleKeys(googleKeys);
});
afterEach(() => {
  process.env = { ...saved };
  setRepositories(undefined);
  setGoogleKeys(undefined);
  vi.restoreAllMocks();
});

async function sign(key: Pair, kid: string, iss: string, aud: string, sub: string, claims: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ nonce: nonceB64(), ...claims })
    .setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(iss)
    .setAudience(aud)
    .setSubject(sub)
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .sign(key.privateKey);
}
/** Apple identity token; no e-mail claim unless given (CAP-65 asked for no scope). */
const appleToken = (sub: string, claims: Record<string, unknown> = {}) =>
  sign(apple, 'a', APPLE_ISSUER, BUNDLE_ID, sub, claims);
/** Google ID token: always a verified e-mail. */
const googleToken = (sub: string, email = OWNER_EMAIL) =>
  sign(google, 'g', 'https://accounts.google.com', WEB_CLIENT, sub, { email, email_verified: true });

const deps = (env: NodeJS.ProcessEnv = ENV) => ({
  refreshTokens: repos.refreshTokens,
  env,
  getKey: appleGetKey,
  googleKeys,
});
const viaApple = async (token: string, env?: NodeJS.ProcessEnv) =>
  signInWithApple({ identityToken: token, codeVerifier: VERIFIER }, deps(env));
const viaGoogle = async (token: string, env?: NodeJS.ProcessEnv) =>
  signInWithGoogle({ idToken: token, codeVerifier: VERIFIER }, deps(env));
const uidOf = async (p: Promise<{ accessToken: string }>) => verifyAccessToken((await p).accessToken, secret);
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
    return { status: 200, detail: '' };
  } catch (e) {
    return { status: (e as { status: number }).status, detail: (e as Error).message };
  }
};
const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

describe('account-emails setting', () => {
  it('[T-api-102] account-emails: e-mails trimmed and lower-cased, unset or empty → no pairs, bad pair or repeated e-mail fails naming no address; allowedUids includes its uids', () => {
    expect([
      ...accountEmails({ CAP_ACCOUNT_EMAILS: ' A@B.Example = uid1 ,c@d.example=uid1, e@f.example=uid2 ' }),
    ]).toEqual([
      ['a@b.example', 'uid1'],
      ['c@d.example', 'uid1'], // a uid may appear under several e-mails
      ['e@f.example', 'uid2'],
    ]);
    for (const v of [undefined, '', '  ', 'unset']) expect(accountEmails({ CAP_ACCOUNT_EMAILS: v }).size).toBe(0);

    const msg = (v: string) => {
      try {
        accountEmails({ CAP_ACCOUNT_EMAILS: v });
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    };
    for (const bad of [
      'hidden@mail.example',
      'hidden@mail.example=',
      '=uid',
      'hiddenmail.example=uid',
      'hidden@mail.example=u=v',
      'hidden@mail.example=uid,HIDDEN@mail.example=uid',
      'hidden@mail.example=uid,hidden@mail.example=other',
      ' , ',
    ]) {
      const m = msg(bad);
      expect(m, bad).toContain('CAP_ACCOUNT_EMAILS');
      expect(m).not.toContain('hidden');
    }
    expect(msg('ok@mail.example=uid,hidden@mail.example=uid,hidden@mail.example=uid')).toContain('pair 3');

    expect([...allowedUids({ ...ENV, CAP_ACCOUNT_EMAILS: `${OWNER_EMAIL}=${EMAIL_ONLY_UID}` })].sort()).toEqual(
      [EDU_SUB, 'other-device-is-same-sub', 'mapped-google-uid', EMAIL_ONLY_UID].sort(),
    );
    expect([...allowedUids({ CAP_ALLOWED_APPLE_SUBS: 'unset', CAP_ACCOUNT_EMAILS: 'x@y.example=u' })]).toEqual(['u']);
  });
});

describe('Apple by verified e-mail', () => {
  it('[T-api-103] Apple: unlisted sub + verified e-mail in account-emails → that uid; unverified or no e-mail → 403 (sub only without e-mail); an allowed sub wins', async () => {
    quiet();
    // The verifier returns the e-mail claims; Apple sends email_verified as true or "true".
    const verify = async (claims: Record<string, unknown>) =>
      verifyAppleIdentity(
        { identityToken: await appleToken(STRANGER_SUB, claims), codeVerifier: VERIFIER },
        { clientIds: [BUNDLE_ID], getKey: appleGetKey },
      );
    expect(await verify({ email: OWNER_EMAIL, email_verified: 'true' })).toEqual({
      sub: STRANGER_SUB,
      email: OWNER_EMAIL,
      emailVerified: true,
    });
    expect(await verify({ email: OWNER_EMAIL, email_verified: true })).toMatchObject({ emailVerified: true });
    expect(await verify({ email: OWNER_EMAIL, email_verified: 'false' })).toMatchObject({ emailVerified: false });
    expect(await verify({})).toEqual({ sub: STRANGER_SUB, emailVerified: false });

    // A second Apple ID (not in allowed-apple-subs) with the owner's verified e-mail opens the owner's collection.
    expect(await uidOf(viaApple(await appleToken(STRANGER_SUB, { email: OWNER_EMAIL, email_verified: 'true' })))).toBe(
      EDU_SUB,
    );

    // Unverified or absent email_verified → 403, and the unverified address is not echoed.
    for (const claims of [{ email: OWNER_EMAIL, email_verified: false }, { email: OWNER_EMAIL }]) {
      const r = await refusal(viaApple(await appleToken(STRANGER_SUB, claims)));
      expect(r.status).toBe(403);
      expect(r.detail).toContain(STRANGER_SUB);
      expect(r.detail).not.toContain(OWNER_EMAIL);
    }
    // No e-mail at all → 403 naming the provider and the sub only.
    const noEmail = await refusal(viaApple(await appleToken(STRANGER_SUB)));
    expect(noEmail).toEqual({
      status: 403,
      detail: `This Apple account is not mapped (sub ${STRANGER_SUB}): add it to allowed-apple-subs or account-emails`,
    });
    // Verified e-mail that is not listed → 403 naming the sub and the e-mail.
    const unlisted = await refusal(
      viaApple(await appleToken(STRANGER_SUB, { email: OTHER_EMAIL, email_verified: true })),
    );
    expect(unlisted.status).toBe(403);
    expect(unlisted.detail).toContain(`sub ${STRANGER_SUB}, email ${OTHER_EMAIL}`);

    // The allow-listed sub wins over an e-mail mapped to a different uid.
    const env = { ...ENV, CAP_ACCOUNT_EMAILS: `${OWNER_EMAIL}=${EMAIL_ONLY_UID}` };
    expect(await uidOf(viaApple(await appleToken(EDU_SUB, { email: OWNER_EMAIL, email_verified: true }), env))).toBe(
      EDU_SUB,
    );
  });
});

describe('Google by verified e-mail', () => {
  it('[T-api-104] Google: unmapped sub + e-mail in account-emails → that uid; a google-identities sub wins; neither → 403 with the sub and the e-mail', async () => {
    quiet();
    // No google-identities line needed: the e-mail joins the Apple uid (ADR-013 Consequences).
    expect(await uidOf(viaGoogle(await googleToken(GOOGLE_SUB), { ...ENV, CAP_GOOGLE_IDENTITIES: 'unset' }))).toBe(
      EDU_SUB,
    );
    // The token's e-mail is normalised too.
    expect(await uidOf(viaGoogle(await googleToken(GOOGLE_SUB, ` ${OWNER_EMAIL.toUpperCase()}`)))).toBe(EDU_SUB);
    // The explicit sub map wins over the e-mail.
    expect(await uidOf(viaGoogle(await googleToken(MAPPED_GOOGLE_SUB)))).toBe('mapped-google-uid');

    // Neither → 403 over HTTP, body naming the sub and the e-mail.
    const r = await googleH(
      apiEvent({
        body: JSON.stringify({ idToken: await googleToken(GOOGLE_SUB, OTHER_EMAIL), codeVerifier: VERIFIER }),
      }),
    );
    expect(r.statusCode).toBe(403);
    expect(JSON.parse(r.body ?? '{}')).toMatchObject({
      title: 'Forbidden',
      detail: `This Google account is not mapped (sub ${GOOGLE_SUB}, email ${OTHER_EMAIL}): add it to google-identities or account-emails`,
    });
  });
});

describe('refresh for an e-mail-mapped uid', () => {
  it('[T-api-105] a uid only in account-emails can refresh; once it is nowhere, refresh is refused', async () => {
    quiet();
    const env = {
      ...ENV,
      CAP_ALLOWED_APPLE_SUBS: 'unset',
      CAP_GOOGLE_IDENTITIES: 'unset',
      CAP_ACCOUNT_EMAILS: `${OWNER_EMAIL}=${EMAIL_ONLY_UID}`,
    };
    const s1 = await viaGoogle(await googleToken(GOOGLE_SUB), env);
    expect(await verifyAccessToken(s1.accessToken, secret)).toBe(EMAIL_ONLY_UID);
    const s2 = await refreshSession({ refreshToken: s1.refreshToken }, deps(env));
    expect(await verifyAccessToken(s2.accessToken, secret)).toBe(EMAIL_ONLY_UID);
    const gone = await refusal(
      refreshSession({ refreshToken: s2.refreshToken }, deps({ ...env, CAP_ACCOUNT_EMAILS: 'unset' })),
    );
    expect(gone.status).toBe(401);
  });
});

describe('log hygiene', () => {
  it('[T-api-106] no e-mail (nor sub) reaches the logs; refusals log sub-not-allowed or email-not-mapped', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    await viaApple(await appleToken(STRANGER_SUB, { email: OWNER_EMAIL, email_verified: true }));
    await viaApple(await appleToken(STRANGER_SUB, { email: OTHER_EMAIL, email_verified: true })).catch(() => undefined);
    await viaApple(await appleToken(STRANGER_SUB, { email: OTHER_EMAIL })).catch(() => undefined);
    await viaApple(await appleToken(STRANGER_SUB)).catch(() => undefined);
    await viaGoogle(await googleToken(GOOGLE_SUB));
    await viaGoogle(await googleToken(GOOGLE_SUB, OTHER_EMAIL)).catch(() => undefined);
    // A malformed setting is a 500 logged without the address.
    process.env.CAP_ACCOUNT_EMAILS = `${OTHER_EMAIL}`;
    await googleH(
      apiEvent({ body: JSON.stringify({ idToken: await googleToken(GOOGLE_SUB), codeVerifier: VERIFIER }) }),
    );

    const all = lines.join('\n');
    expect(all).toContain('email-not-mapped');
    expect(all).toContain('sub-not-allowed');
    for (const v of [
      OWNER_EMAIL,
      OTHER_EMAIL,
      OWNER_EMAIL.toLowerCase(),
      'secret@',
      STRANGER_SUB,
      GOOGLE_SUB,
      EDU_SUB,
    ]) {
      expect(all).not.toContain(v);
    }
  });
});
