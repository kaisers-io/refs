import { parseLastEnvelope, withResetExitCode, withTempHome } from './add-support.ts';
import { readConfig, readState } from '@kaisers-io/refs-core';
import type { CliContext } from '../../src/context.ts';
import type { RefsHome } from '@kaisers-io/refs-core';
import { expect } from 'vitest';
import { pathExists } from './remove-fixture.ts';
import { run } from '../../src/main.ts';
import { setupTwoRefs } from './sync-support.ts';
import { testContext } from './context.ts';

// Scaffolding for `remove-during-sync.test.ts`: a removal run as a second process would run it, and
// the hook that starts it in the middle of a sync.

type Removal = { ctx: CliContext; dest: string; home: RefsHome; key: string };

/** `refs remove` as another process would run it: its own context, the same home. */
const removeElsewhere = async ({ ctx, key }: Removal): Promise<unknown> => {
  const other = testContext();
  other.ctx.env = { ...ctx.env };
  await run(other.ctx, ['node', 'refs', 'remove', key, '--json']);
  return parseLastEnvelope(other.stdout);
};

const expectGone = async ({ dest, home, key }: Removal): Promise<void> => {
  const config = await readConfig(home);
  const state = await readState(home);
  await expect(pathExists(dest)).resolves.toBe(false);
  expect([config.refs[key], state.refs[key]]).toStrictEqual([undefined, undefined]);
};

/** Runs `remove` once, during the first `git fetch` the context makes. */
const duringFirstFetch = (ctx: CliContext, remove: () => Promise<unknown>): void => {
  const { runner } = ctx;
  let done = false;
  ctx.runner = {
    run: async (cmd, args, opts) => {
      if (!done && args.includes('fetch')) {
        done = true;
        await remove();
      }
      return runner.run(cmd, args, opts);
    },
  };
};

const withTwoRefs = (
  exercise: (fixture: Awaited<ReturnType<typeof setupTwoRefs>>, removal: Removal) => Promise<void>,
): Promise<void> =>
  withResetExitCode(() =>
    withTempHome(async (homeDir) => {
      const fixture = await setupTwoRefs(homeDir);
      const { bad, ctx, home } = fixture;
      await exercise(fixture, { ctx, dest: bad.dest, home, key: bad.key });
    }),
  );

export { duringFirstFetch, expectGone, removeElsewhere, withTwoRefs };
export type { Removal };
