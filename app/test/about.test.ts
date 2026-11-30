// Tests for the NaevaTec credits (CAP-141, SCREENS.md § About and credits): the "by NaevaTec" footer on sign-in, the
// About screen (version line, native line, copy on tap, "Powered by" link, trademark and licence lines), Collection ⋯ →
// About, and Settings' version row opening About.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient } from '../src/api/client';
import { ProblemError } from '../src/api/errors';
import { renderApp, type AppHandle, type ShellContext } from '../src/app';
import { setLanguage, t } from '../src/i18n/i18n';
import { createCapacitorPlatform, type CapacitorPlugins } from '../src/platform/capacitor/capacitor-platform';
import { createWebPlatform } from '../src/platform/web/web-platform';
import { matchRoute } from '../src/router/routes';
import { AboutScreen } from '../src/screens/about-screen';
import { NAEVATEC_LOGO, NAEVATEC_URL, nativeLine, versionLine } from '../src/settings/about';
import { fakeApi, fakePlatform, flush, shellContext, TEST_CONFIG } from './support/fakes';

let root: HTMLElement;
let handle: AppHandle | undefined;

beforeEach(() => {
  root = document.createElement('div');
  document.body.replaceChildren(root);
});

afterEach(() => {
  handle?.destroy();
  handle = undefined;
  setLanguage('en');
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount(path: string, ctx: ShellContext): AppHandle {
  window.history.replaceState(null, '', path);
  handle = renderApp(root, ctx);
  return handle;
}

/** A signed-in shell whose API answers the Collection's and Settings' reads with empty lists. */
async function signedIn(platform = fakePlatform()) {
  const request = vi.fn(async (path: string) => (path.startsWith('/caps') ? { items: [] } : { items: [] }));
  const api = fakeApi({ request: request as unknown as ApiClient['request'] });
  return { ctx: await shellContext({ api, platform }), request };
}

async function about(platform = fakePlatform('web')) {
  const request = vi.fn();
  const ctx = {
    ...(await shellContext({ platform, api: fakeApi({ request }) })),
    navigate: vi.fn(),
    skipSignIn: vi.fn(),
  };
  const route = matchRoute('/about');
  if (!route) throw new Error('no about route');
  const el = AboutScreen(ctx, route);
  document.body.append(el);
  await flush();
  return { el, ctx, request };
}

describe('sign-in credit footer (CAP-141)', () => {
  it('[T-app-286] the sign-in screen ends with "by" and the horizontal NaevaTec logo, not a link, below the buttons and the refused panel', async () => {
    const platform = fakePlatform('web');
    platform.signInWithApple = vi.fn(async (req: { state: string }) => ({ identityToken: 'id', state: req.state }));
    const forbidden = new ProblemError({ title: 'Forbidden', status: 403, detail: 'not allowed' });
    const signInWithApple = vi.fn<ApiClient['signInWithApple']>().mockRejectedValue(forbidden);
    const ctx = await shellContext({ platform, api: fakeApi({ signInWithApple }), signedIn: false });
    mount('/', ctx);

    const screen = root.querySelector('.sign-in');
    const footer = root.querySelector('[data-credit]');
    const logo = footer?.querySelector('img');
    expect(footer?.textContent).toBe(t('signIn.by'));
    expect(logo?.getAttribute('src')).toBe(NAEVATEC_LOGO.horizontal);
    expect(logo?.getAttribute('src')).toBe('/brand/naevatec-logo-horizontal.png');
    expect(logo?.getAttribute('alt')).toBe('NaevaTec');
    expect(footer?.closest('a')).toBeNull();
    expect(footer?.querySelector('a')).toBeNull();
    expect(screen?.lastElementChild).toBe(footer);
    const actions = root.querySelector('.sign-in__actions');
    expect(
      actions && footer && actions.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // After a refusal (403) the message sits in the actions, still above the footer.
    const button = () => root.querySelector<HTMLButtonElement>('button.button--apple');
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    button()?.click();
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe(t('signIn.notAllowed')));
    const alert = root.querySelector('[role="alert"]');
    expect(alert && footer && alert.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.querySelector('.sign-in')?.lastElementChild).toBe(footer);
  });
});

describe('About screen (CAP-141)', () => {
  it('[T-app-287] Collection ⋯ lists About last, and it opens the About screen; Back returns', async () => {
    const { ctx } = await signedIn();
    const app = mount('/', ctx);
    await flush();
    const items = [...root.querySelectorAll<HTMLAnchorElement>('.more-menu .menu a')];
    expect(items.map((a) => a.getAttribute('href'))).toEqual(['/albums', '/exchange', '/settings', '/about']);
    expect(items.at(-1)?.textContent).toBe('About');
    items.at(-1)?.click();
    expect(app.router.current().route.name).toBe('about');
    expect(root.querySelector('h1')?.textContent).toBe('About');

    root.querySelector<HTMLAnchorElement>('[data-action="back"]')?.click();
    await vi.waitFor(() => expect(app.router.current().route.name).toBe('collection'));
  });

  it('[T-app-288] the version line is built from version, commit and build day; no commit leaves out the commit and its comma', () => {
    setLanguage('es');
    expect(versionLine({ version: '0.9.0', commit: 'abc1234', built: '2026-11-30' })).toBe(
      'Versión 0.9.0 (abc1234, 2026-11-30)',
    );
    expect(versionLine({ version: '0.9.0', commit: '', built: '2026-11-30' })).toBe('Versión 0.9.0 (2026-11-30)');
    expect(versionLine({ version: '0.9.0', commit: '', built: '' })).toBe('Versión 0.9.0');
    setLanguage('en');
    expect(versionLine({ version: '0.9.0', commit: 'abc1234', built: '2026-11-30' })).toBe(
      'Version 0.9.0 (abc1234, 2026-11-30)',
    );
  });

  it('[T-app-289] the native line shows when the platform adapter returns app info, and is absent on the web', async () => {
    expect(nativeLine('ios', { version: '1.2', build: '7' })).toBe('App iOS 1.2 (7)');
    expect(nativeLine('android', { version: '1.2', build: '7' })).toBe('App Android 1.2 (7)');
    expect(nativeLine('web', { version: '1.2', build: '7' })).toBeNull();
    expect(nativeLine('ios', null)).toBeNull();

    const ios = fakePlatform('native');
    vi.mocked(ios.appInfo).mockResolvedValue({ version: '1.2', build: '7' });
    const native = await about(ios);
    expect([...native.el.querySelectorAll('[data-copy]')].map((b) => b.textContent)).toEqual([
      versionLine(TEST_CONFIG),
      'App iOS 1.2 (7)',
    ]);
    const web = await about(fakePlatform('web'));
    expect(web.el.querySelector('[data-copy="native"]')).toBeNull();
    expect(web.el.querySelector('[data-copy="version"]')?.textContent).toBe('Version 1.2.3 (abc1234, 2026-11-30)');

    // The adapters: Capacitor's App.getInfo on the phone (null when it fails), always null on the web.
    const getInfo = vi.fn().mockResolvedValueOnce({ version: '1.2', build: '7' }).mockRejectedValueOnce(new Error('x'));
    const plugins = { App: { getInfo }, openWindow: vi.fn() } as unknown as CapacitorPlugins;
    const capacitor = createCapacitorPlatform(fakePlatform('web'), plugins, 'android');
    expect(await capacitor.appInfo()).toEqual({ version: '1.2', build: '7' });
    expect(await capacitor.appInfo()).toBeNull();
    expect(await createWebPlatform(window).appInfo()).toBeNull();
  });

  it('[T-app-290] a tap on a version line copies it and shows "Copied"', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText } });
    const ios = fakePlatform('native');
    vi.mocked(ios.appInfo).mockResolvedValue({ version: '1.2', build: '7' });
    const { el } = await about(ios);
    el.querySelector<HTMLButtonElement>('[data-copy="version"]')?.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith(versionLine(TEST_CONFIG));
    expect(document.querySelector('.toast')?.textContent).toBe('Copied');
    el.querySelector<HTMLButtonElement>('[data-copy="native"]')?.click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith('App iOS 1.2 (7)');
  });

  it('[T-app-291] About shows the mark, the stacked logo, the trademark and the licence lines in es and en, with no API call', async () => {
    setLanguage('es');
    const es = await about();
    expect(es.el.querySelector('h1')?.textContent).toBe('Acerca de');
    expect(es.el.querySelector('[data-brand-mark]')).not.toBeNull();
    expect(es.el.querySelector('.about__name')?.textContent).toBe('CapCollector');
    expect(es.el.querySelector('.about__credit')?.textContent).toContain('Powered by');
    const logo = es.el.querySelector<HTMLImageElement>('.about__credit img');
    expect(logo?.getAttribute('src')).toBe('/brand/naevatec-logo-stacked.png');
    expect(logo?.getAttribute('alt')).toBe('NaevaTec');
    expect(es.el.querySelector('[data-legal="trademark"]')?.textContent).toBe(
      'NaevaTec es una marca registrada de Tikal Technologies, S.L.',
    );
    expect(es.el.querySelector('[data-legal="licence"]')?.textContent).toBe(
      '© 2026 Naevatec (Tikal Technologies S.L.) · Licencia MIT',
    );
    expect(es.request).not.toHaveBeenCalled();
    expect(es.ctx.api.healthz).not.toHaveBeenCalled();

    setLanguage('en');
    const en = await about();
    expect(en.el.querySelector('h1')?.textContent).toBe('About');
    expect(en.el.querySelector('[data-legal="trademark"]')?.textContent).toBe(
      'NaevaTec is a registered trademark of Tikal Technologies, S.L.',
    );
    expect(en.el.querySelector('[data-legal="licence"]')?.textContent).toBe(
      '© 2026 Naevatec (Tikal Technologies S.L.) · MIT licence',
    );
  });

  it("[T-app-292] Settings' version row shows the version line and opens About", async () => {
    const { ctx } = await signedIn();
    const app = mount('/settings', ctx);
    await flush();
    const row = root.querySelector<HTMLAnchorElement>('[data-about="version"] a');
    expect(row?.textContent).toBe('Version 1.2.3 (abc1234, 2026-11-30)');
    row?.click();
    expect(app.router.current().route.name).toBe('about');
    expect(root.querySelector('[data-copy="version"]')?.textContent).toBe(row?.textContent);
  });

  it('[T-app-293] tapping the "Powered by" logo calls the adapter\'s openExternal with www.naeva.com, never navigating the WebView', async () => {
    const platform = fakePlatform('native');
    const { el } = await about(platform);
    const link = el.querySelector<HTMLAnchorElement>('[data-action="naevatec"]');
    expect(link?.getAttribute('aria-label')).toBe('NaevaTec — www.naeva.com');
    expect(link?.getAttribute('href')).toBe(NAEVATEC_URL);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(platform.openExternal).toHaveBeenCalledWith('https://www.naeva.com');

    // The adapters: a new tab without opener on the web; on the phone a window the Capacitor shell hands to the system.
    const open = vi.fn();
    createWebPlatform({ ...window, open } as unknown as Window).openExternal(NAEVATEC_URL);
    expect(open).toHaveBeenCalledWith(NAEVATEC_URL, '_blank', 'noopener');
    const openWindow = vi.fn();
    const plugins = { App: {}, openWindow } as unknown as CapacitorPlugins;
    createCapacitorPlatform(fakePlatform('web'), plugins, 'ios').openExternal(NAEVATEC_URL);
    expect(openWindow).toHaveBeenCalledWith(NAEVATEC_URL);
  });
});
