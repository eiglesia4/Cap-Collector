// App configuration, validated at load (CLAUDE.md § conventions): API base URL from VITE_API_URL, optionally
// overridden from Settings in development builds (CAP-21), the build version, and the Sign in with Apple web
// client (CAP-22: VITE_APPLE_SERVICE_ID + VITE_APPLE_REDIRECT_URI, see doc/plans/CAP-22-sign-in.md) and the public
// web origin that share links point at (CAP-31: VITE_WEB_URL, ADR-008 §5 as amended 2026-11-07), and the Google
// Identity Services web client (CAP-111, ADR-011 §3: VITE_GOOGLE_CLIENT_ID, optional). CAP-141: the build's short
// commit and day, injected next to the version for the About screen.

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export interface AppConfig {
  /** Build-time API base URL without trailing slash, or null when the build has none. */
  readonly apiUrl: string | null;
  readonly version: string;
  /** Short git commit of the build, `''` when the build had no git (CAP-141). */
  readonly commit: string;
  /** Build day, `YYYY-MM-DD` (CAP-141). */
  readonly built: string;
  /** Development build: shows the API URL override in Settings. */
  readonly dev: boolean;
  /** Sign in with Apple web client, or null when the build has none (the sign-in screen then says so). */
  readonly apple: AppleConfig | null;
  /** Public HTTPS origin of the web build (`https://caps.example.com`), or null when the build has none. */
  readonly webUrl: string | null;
  /** Google web OAuth client (ADR-011), or null when the build has none (no Google button then). */
  readonly google: GoogleConfig | null;
}

/** The Web client id from Google Cloud (`<n>-<id>.apps.googleusercontent.com`); not a secret (ADR-011). */
export interface GoogleConfig {
  readonly clientId: string;
}

/** Apple Services ID and the return URL registered for it (the CloudFront web URL, CAP-16). */
export interface AppleConfig {
  readonly serviceId: string;
  readonly redirectUri: string;
}

export interface ConfigEnv {
  readonly VITE_API_URL?: string | undefined;
  readonly VITE_APPLE_SERVICE_ID?: string | undefined;
  readonly VITE_APPLE_REDIRECT_URI?: string | undefined;
  readonly VITE_WEB_URL?: string | undefined;
  readonly VITE_GOOGLE_CLIENT_ID?: string | undefined;
  readonly DEV: boolean;
}

/** `''`/undefined → null; an http(s) URL → normalised without trailing slash; anything else throws. */
export function parseApiUrl(value: string | undefined): string | null {
  const raw = value?.trim() ?? '';
  if (raw === '') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`API URL is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError(`API URL must be http or https: ${raw}`);
  }
  return url.href.replace(/\/+$/, '');
}

/** Both empty → null; both set → validated (Apple only accepts https return URLs); one without the other throws. */
export function parseAppleConfig(serviceId: string | undefined, redirectUri: string | undefined): AppleConfig | null {
  const id = serviceId?.trim() ?? '';
  const uri = redirectUri?.trim() ?? '';
  if (id === '' && uri === '') return null;
  if (id === '' || uri === '') {
    throw new ConfigError('VITE_APPLE_SERVICE_ID and VITE_APPLE_REDIRECT_URI must be set together');
  }
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new ConfigError(`Apple return URL is not a valid URL: ${uri}`);
  }
  if (url.protocol !== 'https:') throw new ConfigError(`Apple return URL must be https: ${uri}`);
  return { serviceId: id, redirectUri: url.href };
}

/** `''`/undefined → null; an https origin (a trailing `/` is allowed) → `https://host[:port]`; anything else throws. */
export function parseWebUrl(value: string | undefined): string | null {
  const raw = value?.trim() ?? '';
  if (raw === '') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`Web URL is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'https:') throw new ConfigError(`Web URL must be https: ${raw}`);
  // Share links append `/cap/<id>` and the SPA lives at the root, so only a bare origin is accepted.
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
    throw new ConfigError(`Web URL must be an origin without path, query or credentials: ${raw}`);
  }
  return url.origin;
}

/** `''`/undefined → null; a Google OAuth client id (`….apps.googleusercontent.com`) → config; anything else throws. */
export function parseGoogleConfig(value: string | undefined): GoogleConfig | null {
  const clientId = value?.trim() ?? '';
  if (clientId === '') return null;
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new ConfigError(`Google client id must end in .apps.googleusercontent.com: ${clientId}`);
  }
  return { clientId };
}

/** What vite.config.ts injects at build time (CAP-21, CAP-141). */
export interface BuildInfo {
  readonly version: string;
  readonly commit: string;
  readonly built: string;
}

export function loadConfig(env: ConfigEnv, build: BuildInfo): AppConfig {
  return {
    apiUrl: parseApiUrl(env.VITE_API_URL),
    version: build.version,
    commit: build.commit,
    built: build.built,
    dev: env.DEV,
    apple: parseAppleConfig(env.VITE_APPLE_SERVICE_ID, env.VITE_APPLE_REDIRECT_URI),
    webUrl: parseWebUrl(env.VITE_WEB_URL),
    google: parseGoogleConfig(env.VITE_GOOGLE_CLIENT_ID),
  };
}

/** Store key of the development-only API URL override. */
export const DEV_API_URL_KEY = 'cap.devApiUrl';
