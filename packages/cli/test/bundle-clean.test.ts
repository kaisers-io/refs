import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

// `npm pack` takes everything in `dist`, so a file left there by an earlier build would be in a
// locally packed tarball. This runs the real build configuration into a directory of its own: the
// shared `dist` must not be rebuilt while other files run it (`bundle-build-once.test.ts`).

const PACKAGE_DIR = join(import.meta.dirname, '..');
const TSDOWN = join(PACKAGE_DIR, '../../node_modules/tsdown/dist/run.mjs');
const BUILD_TIMEOUT_MS = 60_000;

describe('the CLI build', () => {
  it(
    'leaves nothing of an earlier build in its output directory',
    async () => {
      expect.hasAssertions();
      const outDir = await mkdtemp(join(PACKAGE_DIR, 'node_modules', '.refs-build-test-'));
      try {
        await writeFile(join(outDir, 'stray.mjs'), '');

        await promisify(execFile)(process.execPath, [TSDOWN, '--out-dir', outDir], {
          cwd: PACKAGE_DIR,
        });

        await expect(readdir(outDir)).resolves.toStrictEqual(['refs.mjs']);
      } finally {
        await rm(outDir, { force: true, recursive: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );
});
