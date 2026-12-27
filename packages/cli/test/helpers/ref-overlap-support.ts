import { checkoutPath, resolveHome, zRefKey } from '@kaisers-io/refs-core';
import { join, sep } from 'node:path';
import { markCheckoutPresent, seedConfig } from './ref-fixtures.ts';
import {
  parseLastEnvelope,
  realContextFor,
  withResetExitCode,
  withTempHome,
} from './add-support.ts';
import { readdir, writeFile } from 'node:fs/promises';
import type { RefsHome } from '@kaisers-io/refs-core';
import { run } from '../../src/main.ts';

// Two repositories where one path is a segment prefix of the other, as on
// android.googlesource.com: the second checkout would live inside the first.

const OUTER = 'git.example.test/platform/build';
const INNER = `${OUTER}/soong`;
const DEEP = `${OUTER}/tools/deep/inner`;
/** Shares the string prefix, not the directory. */
const SIBLING = 'git.example.test/platform/build-extra';

const entryFor = (key: string): Record<string, unknown> => ({
  default_branch: 'main',
  description: 'An overlap fixture.',
  url: `https://${key}`,
});

type Fixture = ReturnType<typeof realContextFor> & { home: RefsHome };

const pathOf = (home: RefsHome, key: string): string => checkoutPath(home, zRefKey.parse(key));

/** `keys` configured, each with a checkout holding one file. */
const setup = async (homeDir: string, keys: readonly string[]): Promise<Fixture> => {
  const context = realContextFor(homeDir);
  const home = resolveHome(context.ctx.env);
  await seedConfig(home, Object.fromEntries(keys.map((key) => [key, entryFor(key)])));
  await Promise.all(
    keys.map(async (key) => {
      await markCheckoutPresent(pathOf(home, key));
      await writeFile(join(pathOf(home, key), 'source.txt'), key);
    }),
  );
  return { ...context, home };
};

const withSetup = (keys: readonly string[], exercise: (fixture: Fixture) => Promise<void>) =>
  withResetExitCode(() =>
    withTempHome(async (homeDir) => {
      await exercise(await setup(homeDir, keys));
    }),
  );

const refs = async (fixture: Fixture, ...args: string[]): Promise<unknown> => {
  await run(fixture.ctx, ['node', 'refs', ...args, '--json']);
  return parseLastEnvelope(fixture.stdout);
};

/** Everything under `dir`, `/`-separated on every platform; empty when `dir` is gone. */
const treeOf = async (dir: string): Promise<string[]> => {
  try {
    const entries = await readdir(dir, { recursive: true });
    return entries.map((entry) => entry.replaceAll(sep, '/')).toSorted();
  } catch {
    return [];
  }
};

export { DEEP, INNER, OUTER, SIBLING, entryFor, pathOf, refs, treeOf, withSetup };
export type { Fixture };
