// Test doubles shared by the app tests (CAP-21, CAP-22): in-memory store, fake platform, fake API, a full shell
// context (signed in unless asked otherwise).
import { vi } from 'vitest';

import { createApiClient, type ApiClient } from '../../src/api/client';
import { createApiUrlSetting } from '../../src/api-url';
import type { Session } from '../../src/api/schema';
import type { ShellContext } from '../../src/app';
import { createBatchContext } from '../../src/batch/context';
import { memoryBatchStore } from '../../src/batch/store';
import { createCaptureStore } from '../../src/capture/context';
import type { CropCheckDeps } from '../../src/components/crop-check';
import type { CapPhoto, RasterCodec } from '../../src/images/resize';
import type { AppConfig } from '../../src/config';
import type { KeyValueStore, Platform } from '../../src/platform/platform';
import { createSessionStore } from '../../src/session/session-store';

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => void data.set(key, value),
    remove: async (key) => void data.delete(key),
  };
}

export function fakePlatform(kind: 'web' | 'native' = 'native', store = memoryStore()): Platform {
  return {
    kind,
    os: kind === 'web' ? 'web' : 'ios',
    features: { camera: kind === 'native', appleSignIn: true, nativePlace: kind === 'native', batch: true },
    camera: vi.fn(async () => null),
    pickFiles: vi.fn(async () => []),
    share: vi.fn(async () => false),
    store,
    prepareAppleSignIn: vi.fn(async () => undefined),
    signInWithApple: vi.fn(async () => null),
    supportsNativeAppleSignIn: () => false,
    google: null,
    onDeepLink: vi.fn(() => () => undefined),
    onBackButton: vi.fn(() => () => undefined),
    exitApp: vi.fn(),
    currentPlace: vi.fn(async () => null),
    appInfo: vi.fn(async () => null),
    openExternal: vi.fn(),
  };
}

export const TEST_SESSION: Session = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: '2030-01-01T00:00:00.000Z',
};

/** An ApiClient whose every method is a mock (override the ones a test cares about). */
export function fakeApi(overrides: Partial<ApiClient> = {}): ApiClient {
  return {
    request: vi.fn(),
    healthz: vi.fn(async () => ({ status: 'ok' as const })),
    signInWithApple: vi.fn(async () => TEST_SESSION),
    signInWithGoogle: vi.fn(async () => TEST_SESSION),
    refresh: vi.fn(async () => true),
    ...overrides,
  };
}

export const TEST_CONFIG: AppConfig = {
  apiUrl: 'https://api.test',
  version: '1.2.3',
  commit: 'abc1234',
  built: '2026-11-30',
  dev: true,
  apple: null,
  webUrl: null,
  google: null,
};

export async function shellContext(
  overrides: {
    config?: AppConfig;
    kind?: 'web' | 'native';
    api?: ApiClient;
    platform?: Platform;
    signedIn?: boolean;
  } = {},
): Promise<ShellContext> {
  const config = overrides.config ?? TEST_CONFIG;
  const platform = overrides.platform ?? fakePlatform(overrides.kind);
  const session = createSessionStore(platform.store);
  if (overrides.signedIn ?? true) await session.save(TEST_SESSION);
  const apiUrl = createApiUrlSetting(config, platform.store);
  const api = overrides.api ?? createApiClient({ baseUrl: apiUrl.current, session, fetch: vi.fn() });
  return {
    config,
    platform,
    session,
    api,
    apiUrl,
    capture: createCaptureStore(),
    batch: createBatchContext(memoryBatchStore()),
  };
}

export function json(status: number, body: unknown, contentType = 'application/json'): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

/** Resolves after pending promise callbacks have run. */
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Crop check doubles (CAP-89; happy-dom has no canvas): a 2000 × 1500 photo drawn at 1600 × 1200, no cap found (the
 * centred fallback circle), and a cropper that returns `photoOf(file)` for the decoded file.
 */
export function fakeCropCheck(photoOf: (file: Blob) => CapPhoto) {
  const codec: RasterCodec = {
    decode: vi.fn(async (file: Blob) => ({ source: file as unknown as CanvasImageSource, width: 2000, height: 1500 })),
    raster: vi.fn(async (_image, _crop, width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    })),
    encode: vi.fn(async () => null),
    encodeRaster: vi.fn(async () => null),
  };
  const detect = vi.fn<NonNullable<CropCheckDeps['detect']>>(() => ({
    circles: [],
    medianRadius: 0,
    scale: 1.25,
    truncated: false,
  }));
  const crop = vi.fn(async (input: Parameters<NonNullable<CropCheckDeps['crop']>>[0]) =>
    photoOf(('image' in input ? input.image.source : new Blob()) as unknown as Blob),
  );
  return { codec, detect, crop } satisfies CropCheckDeps;
}
