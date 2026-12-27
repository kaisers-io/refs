import { describe, expect, it } from 'vitest';
import {
  initHome,
  realContextFor,
  withResetExitCode,
  withTempHome,
} from '../helpers/add-support.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { addRefViaDescription } from '../helpers/sync-support.ts';
import { appendFile } from 'node:fs/promises';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { ensureManagedCheckout } from '../../src/commands/add-checkout-guards.ts';
import { join } from 'node:path';
import { resolveHome } from '@kaisers-io/refs-core';

describe('the managed-checkout check on a config git cannot read', () => {
  it(
    'refuses the checkout without calling it foreign or telling the reader to delete it',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { ctx, stdout } = realContextFor(homeDir);
          await initHome(ctx);
          const { url } = await createFixtureRepo();
          const { dest } = await addRefViaDescription(ctx, stdout, url);
          const { hooksDir } = resolveHome(ctx.env);
          await expect(
            ensureManagedCheckout(ctx.runner, { dest, hooksDir }),
          ).resolves.toBeUndefined();

          await appendFile(join(dest, '.git', 'config'), '\n[broken\n');

          const checked = ensureManagedCheckout(ctx.runner, { dest, hooksDir });
          await expect(checked).rejects.toThrow(/cannot tell whether .*bad config line/su);
          await expect(checked).rejects.not.toThrow(/rm -rf|not refs-managed/u);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
