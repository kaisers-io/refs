import { initHome, realContextFor, withResetExitCode, withTempHome } from './add-support.ts';
import type { CliContext } from '../../src/context.ts';
import type { RunResult } from '@kaisers-io/refs-core';
import { addRefViaDescription } from './sync-support.ts';
import { createFixtureRepo } from './fixture-repo.ts';
import { ensureCheckoutOrigin } from '../../src/commands/add-checkout-guards.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { vi } from 'vitest';

// A ref whose url the user's git config rewrites, for `instead-of-origin*.test.ts`.

const CONFIGURED_URL = 'https://forge.invalid/acme/widget';
const OTHER_URL = 'https://forge.invalid/someone/else';

/** What a user's `[url "<mirror>"] insteadOf = <configured url>` does, through the environment. */
const mirrorTo = (mirror: string): void => {
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', `url.${mirror}.insteadOf`);
  vi.stubEnv('GIT_CONFIG_VALUE_0', CONFIGURED_URL);
};

/** git with nothing added, as a result rather than an exception. */
const plainGit = async (cwd: string, args: readonly string[]): Promise<RunResult> => {
  try {
    const { stderr, stdout } = await promisify(execFile)('git', [...args], { cwd });
    return { exitCode: 0, stderr, stdout };
  } catch (error) {
    const { code, stderr, stdout } = error as { code: number; stderr: string; stdout: string };
    return { exitCode: code, stderr, stdout };
  }
};

type Added = { ctx: CliContext; dest: string; stdout: string[] };

const withMirroredRef = (exercise: (added: Added) => Promise<void>): Promise<void> =>
  withResetExitCode(() =>
    withTempHome(async (homeDir) => {
      const { url } = await createFixtureRepo();
      // First: the runner keeps the environment it was created in.
      mirrorTo(url);
      try {
        const { ctx, stdout } = realContextFor(homeDir);
        await initHome(ctx);
        const { dest } = await addRefViaDescription(ctx, stdout, CONFIGURED_URL);
        await exercise({ ctx, dest, stdout });
      } finally {
        vi.unstubAllEnvs();
      }
    }),
  );

const originCheck = ({ ctx, dest }: Added): Promise<void> =>
  ensureCheckoutOrigin(ctx.runner, { allowFileUrls: true, dest, expectedUrl: CONFIGURED_URL });

export { CONFIGURED_URL, OTHER_URL, originCheck, plainGit, withMirroredRef };
