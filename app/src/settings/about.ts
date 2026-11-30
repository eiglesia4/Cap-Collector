// About and credits (CAP-141, SCREENS.md § About and credits; design/brand/README.md § NaevaTec credit), DOM-free: the
// version line `Versión <version> (<commit>, <build date>)` (a missing commit is left out with its comma), the native
// app line `App iOS 1.2 (7)` / `App Android 1.2 (7)`, the NaevaTec logo files served from app/public/brand/ and the
// link the "Powered by" logo opens in the system browser.
import type { AppConfig } from '../config.js';
import { t } from '../i18n/i18n.js';
import type { NativeAppInfo, PlatformOs } from '../platform/platform.js';

/** Where the "Powered by" logo leads (the owner, 2026-11-30). */
export const NAEVATEC_URL = 'https://www.naeva.com';

/** The owner's logo files, copied byte for byte from doc/spec/design/brand/ (never recoloured or cropped). */
export const NAEVATEC_LOGO = {
  horizontal: `${import.meta.env.BASE_URL}brand/naevatec-logo-horizontal.png`,
  stacked: `${import.meta.env.BASE_URL}brand/naevatec-logo-stacked.png`,
} as const;

/** `Versión 0.9.0 (abc1234, 2026-11-30)`; without a commit `Versión 0.9.0 (2026-11-30)`. */
export function versionLine(build: Pick<AppConfig, 'version' | 'commit' | 'built'>): string {
  const parts = [build.commit, build.built].filter((part) => part !== '');
  return parts.length === 0
    ? t('about.version', { version: build.version })
    : t('about.versionBuild', { version: build.version, build: parts.join(', ') });
}

/** `App iOS 1.2 (7)` / `App Android 1.2 (7)`; null on the web or without native info. */
export function nativeLine(os: PlatformOs, info: NativeAppInfo | null): string | null {
  if (info === null || os === 'web') return null;
  return t(os === 'ios' ? 'about.nativeIos' : 'about.nativeAndroid', { version: info.version, build: info.build });
}
