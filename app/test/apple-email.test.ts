// Sign in with Apple asks for the e-mail, and a refusal shows what to add on the server (CAP-128; ADR-013 §2–§3;
// SCREENS.md § Sign-in): the web popup and the native plugin request the `email` scope; a 403 shows the `sub` and,
// when there is one, the e-mail, each with a copy button and the setting it belongs in, read tolerantly from the
// Problem detail and then from the identity token; with neither, the raw detail.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient } from '../src/api/client';
import { HttpError, ProblemError } from '../src/api/errors';
import { renderApp, type AppHandle } from '../src/app';
import { refusalFrom } from '../src/auth/refusal';
import { t } from '../src/i18n/i18n';
import { createAppleWebSignIn } from '../src/platform/web/apple-sign-in';
import { fakeApi, fakePlatform, flush, shellContext } from './support/fakes';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUB = '001234.abcdef0123456789abcdef0123456789.1234';
const EMAIL = 'owner@example.com';
const b64url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const jwt = (payload: unknown) => `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify(payload))}.sig`;
const forbidden = (detail?: string) =>
  new ProblemError({ title: 'Forbidden', status: 403, ...(detail !== undefined ? { detail } : {}) });

describe('Sign in with Apple and the e-mail (CAP-128)', () => {
  let handle: AppHandle | undefined;
  afterEach(() => {
    handle?.destroy();
    handle = undefined;
    document.body.replaceChildren();
  });

  /** The sign-in screen whose Apple sheet answers `token` and whose API refuses with `error`. */
  async function refused(token: string, error: unknown) {
    const platform = fakePlatform('native');
    platform.signInWithApple = vi.fn(async (req) => ({ identityToken: token, state: req.state }));
    const signInWithApple = vi.fn<ApiClient['signInWithApple']>().mockRejectedValue(error);
    const ctx = await shellContext({ platform, api: fakeApi({ signInWithApple }), signedIn: false });
    window.history.replaceState(null, '', '/');
    const root = document.body.appendChild(document.createElement('div'));
    handle = renderApp(root, ctx);
    const button = () => root.querySelector<HTMLButtonElement>('.button--apple');
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    button()?.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe(t('signIn.notAllowed')));
    for (let i = 0; i < 3; i++) await flush();
    return root;
  }

  it('[T-app-261] the web popup asks for the email scope (usePopup kept) and the native plugin requests [.email]', async () => {
    const sdk = { init: vi.fn(), signIn: vi.fn() };
    const apple = createAppleWebSignIn(
      { serviceId: 'com.naevatec.collectors.web', redirectUri: 'https://caps.example.com/' },
      async () => sdk,
    );
    await apple.prepare({ nonce: 'n', state: 's' });
    expect(sdk.init).toHaveBeenCalledWith(expect.objectContaining({ scope: 'email', usePopup: true }));
    const plugin = readFileSync(join(APP, 'ios', 'App', 'App', 'AppleSignInPlugin.swift'), 'utf8');
    expect(plugin).toContain('request.requestedScopes = [.email]');
    expect(plugin).not.toMatch(/\.fullName/);
  });

  it('[T-app-262] a 403 naming the sub and the e-mail shows both, each with its copy button and setting', async () => {
    const root = await refused(jwt({ sub: SUB }), forbidden(`Apple account not allowed (sub ${SUB}, email ${EMAIL})`));
    const sub = root.querySelector('[data-sub-provider="apple"]');
    const email = root.querySelector('[data-refusal="email"]');
    expect(sub?.querySelector('p')?.textContent).toBe(t('signIn.notAllowedSub'));
    expect(t('signIn.notAllowedSub')).toContain('allowed-apple-subs');
    expect(sub?.querySelector('code')?.textContent).toBe(SUB);
    expect(email?.querySelector('p')?.textContent).toBe(t('signIn.notAllowedEmail'));
    expect(t('signIn.notAllowedEmail')).toContain('account-emails');
    expect(email?.querySelector('code')?.textContent).toBe(EMAIL);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    email?.querySelector<HTMLButtonElement>('button')?.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(EMAIL);
    sub?.querySelector<HTMLButtonElement>('button')?.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(SUB);

    // The same for Google (detail as the API writes it), and the token's own e-mail when the detail has none.
    expect(refusalFrom(forbidden(`not mapped in google-identities (sub 1098, email ${EMAIL})`), null)).toEqual({
      sub: '1098',
      email: EMAIL,
    });
    expect(refusalFrom(forbidden('may not use this installation'), jwt({ sub: SUB, email: EMAIL }))).toEqual({
      sub: SUB,
      email: EMAIL,
    });
  });

  it('[T-app-263] a 403 with only a sub still shows it alone (regression); with nothing readable, the raw detail', async () => {
    const onlySub = await refused(jwt({ sub: SUB }), forbidden('This Apple account may not use this installation'));
    expect(onlySub.querySelector('[data-sub-provider="apple"] code')?.textContent).toBe(SUB);
    expect(onlySub.querySelector('[data-refusal="email"]')).toBeNull();
    handle?.destroy();
    document.body.replaceChildren();

    const raw = await refused('not-a-jwt', forbidden('Refused by policy X'));
    expect(raw.querySelector('[data-sub-provider]')).toBeNull();
    expect(raw.querySelector('[data-refusal="detail"]')?.textContent).toBe('Refused by policy X');
    expect(refusalFrom(new HttpError(403), 'not-a-jwt')).toEqual({});
    expect(refusalFrom(forbidden(), null)).toEqual({});
  });
});
