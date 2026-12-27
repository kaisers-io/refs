import { appendFile, rename, rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { expectCheck, findCheck, runDoctorJson } from '../helpers/doctor-support.ts';
import {
  initHome,
  realContextFor,
  withResetExitCode,
  withTempHome,
} from '../helpers/add-support.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { addRefViaDescription } from '../helpers/sync-support.ts';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { join } from 'node:path';
import { run } from '../../src/main.ts';

// Every checkout stores the absolute path of the hooks directory, so all of them fail the guard
// once the home has another path.

type Fixture = ReturnType<typeof realContextFor> & { dest: string };

/** A home with one ref. */
const homeWithRef = async (homeDir: string): Promise<Fixture> => {
  const context = realContextFor(homeDir);
  await initHome(context.ctx);
  const { url } = await createFixtureRepo();
  const { dest } = await addRefViaDescription(context.ctx, context.stdout, url);
  return { ...context, dest };
};

const guardDetail = async ({ ctx, stdout }: Pick<Fixture, 'ctx' | 'stdout'>): Promise<string> =>
  String(findCheck(await runDoctorJson(ctx, stdout), 'hooks-guard')?.detail);

describe('refs doctor after the refs home was moved', () => {
  it(
    'shows the stored path, and its advice clears the finding',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (parent) => {
          await homeWithRef(join(parent, 'old'));
          await rename(join(parent, 'old'), join(parent, 'new'));
          const moved = realContextFor(join(parent, 'new'));

          const detail = await guardDetail(moved);
          expect(detail).toContain(`(stores ${join(parent, 'old', 'hooks')})`);
          expect(detail).toMatch(/delete its directory, then run: refs sync$/u);
          expect(detail).not.toContain('refs init');

          await rm(join(parent, 'new', 'sources'), { recursive: true });
          await run(moved.ctx, ['node', 'refs', 'sync', '--json']);

          expectCheck(await runDoctorJson(moved.ctx, moved.stdout), 'hooks-guard', {
            detailContains: '1 checkout(s) guarded',
            status: 'ok',
          });
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});

describe('refs doctor on a checkout with a marker it cannot match', () => {
  it.each([
    [
      'whose config is broken',
      '\n[broken\n',
      /could not be read for: \S+ \(.*bad config line .*\)$/su,
    ],
    ['set by another tool', '\n[core]\n\thooksPath = .husky/_\n', /\(stores \.husky\/_\)/u],
  ])(
    'reports one %s, without a command that deletes it',
    async (_what, addition, expected) => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const fixture = await homeWithRef(homeDir);
          await appendFile(join(fixture.dest, '.git', 'config'), addition);

          const detail = await guardDetail(fixture);

          expect(detail).toMatch(expected);
          expect(detail).not.toMatch(/rm -|refs init/u);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
