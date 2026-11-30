// Vite build for the single bundle served on iPhone (Capacitor, webDir dist/) and on the web (S3) — ADR-001.
// The app version is injected at build time for the Settings screen (CAP-21); the short git commit and the build day
// too, for the About version line (CAP-141, SCREENS.md § About and credits: `''` commit when git is unavailable). `@jsquash/webp` (WebP wasm fallback,
// ADR-010 §1, CAP-88) is kept out of the dev server's pre-bundling, which breaks its `new URL('*.wasm',
// import.meta.url)` lookup; `vite build` emits the wasm as hashed assets loaded only by the dynamic import.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { defineConfig } from 'vite';

const pkg: unknown = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const version =
  typeof pkg === 'object' && pkg && 'version' in pkg && typeof pkg.version === 'string' ? pkg.version : '';

/** Short commit of the checkout being built, or `''` outside a git checkout / without git. */
function gitCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/** The build day, `YYYY-MM-DD` (UTC). */
const built = new Date().toISOString().slice(0, 10);

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(gitCommit()),
    __APP_BUILT__: JSON.stringify(built),
  },
  build: { outDir: 'dist', target: 'es2022' },
  optimizeDeps: { exclude: ['@jsquash/webp'] },
});
