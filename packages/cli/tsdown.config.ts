import { chmod } from 'node:fs/promises';
import { defineConfig } from 'tsdown';

const BUNDLE_PATH = 'dist/refs.mjs';
const EXECUTABLE_MODE = 0o755;

// Deterministic single-file ESM bundle: no hashes in the filename so CI can prove the build is
// reproducible (scripts/check-bundle-determinism.sh builds twice and compares sha256 output).
// Minification is still deterministic for a fixed input (rolldown/oxc's minifier has no
// randomness/timestamps), so it doesn't break that check.
//
// Entry is `src/index.ts`, not `src/main.ts`: `main.ts` only exports `run` (a library module), the
// `if (import.meta.main)` self-invocation that actually executes the CLI when run as a script
// lives in `index.ts`. Bundling `main.ts` alone would produce a shebang script that defines `run`
// but never calls it. Verified empirically that `import.meta.main` survives bundling (it's native
// Node ESM syntax, not something rolldown rewrites) and evaluates `true` when the bundle is
// invoked directly.
export default defineConfig({
  // `npm pack` takes everything in `dist`, so a file left from an earlier build would ship.
  clean: true,
  // Bundle everything: the published package has no dependencies.
  deps: { alwaysBundle: [/.*/u] },
  dts: false,
  entry: { refs: 'src/index.ts' },
  format: 'esm',
  // For size: 351 KB minified against 864 KB without (0.21.0), in a package users install globally.
  // Unminified, the bundle also carries the source's doc comments.
  minify: true,
  onSuccess: async () => {
    await chmod(BUNDLE_PATH, EXECUTABLE_MODE);
  },
  outDir: 'dist',
  outExtensions: () => ({ js: '.mjs' }),
  outputOptions: { banner: '#!/usr/bin/env node' },
  platform: 'node',
  target: 'node26',
});
