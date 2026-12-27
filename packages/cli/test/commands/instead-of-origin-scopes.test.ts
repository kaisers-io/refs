import {
  CONFIGURED_URL,
  OTHER_URL,
  originCheck,
  plainGit,
  withMirroredRef,
} from '../helpers/mirrored-ref.ts';
import { describe, expect, it, vi } from 'vitest';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { ensureCheckoutOrigin } from '../../src/commands/add-checkout-guards.ts';
import { gitFor } from '../helpers/sync-support.ts';
import { join } from 'node:path';
import { realContextFor } from '../helpers/add-support.ts';
import { writeFile } from 'node:fs/promises';

// What git fetches from is decided by more files than `.git/config`.

const SUITE_OPTS = { timeout: SLOW_IO_TIMEOUT_MS };

describe('a checkout whose git configuration is more than its own config file', SUITE_OPTS, () => {
  it.each(['config', 'config.worktree'])(
    'refuses a checkout with a broken .git/%s',
    async (name) => {
      expect.hasAssertions();
      await withMirroredRef(async (added) => {
        await writeFile(join(added.dest, '.git', name), '[broken');

        const checked = originCheck(added);
        await expect(checked).rejects.toThrow(/cannot read the git config .*bad config line/su);
        await expect(checked).rejects.not.toThrow(/remove the checkout/u);
      });
    },
  );

  it('refuses a checkout whose origin a config outside it overrides', async () => {
    expect.hasAssertions();
    await withMirroredRef(async (added) => {
      vi.stubEnv('GIT_CONFIG_KEY_0', 'remote.origin.url');
      vi.stubEnv('GIT_CONFIG_VALUE_0', OTHER_URL);
      const { ctx } = realContextFor(String(added.ctx.env['REFS_HOME']));

      await expect(originCheck({ ...added, ctx })).rejects.toThrow(/several origin urls/u);
    });
  });

  it('refuses a rewrite that its own config includes', async () => {
    expect.hasAssertions();
    await withMirroredRef(async ({ dest }) => {
      const included = join(dest, '..', 'included');
      await gitFor(dest, [
        'config',
        '--file',
        included,
        `url.${OTHER_URL}.insteadOf`,
        CONFIGURED_URL,
      ]);
      await gitFor(dest, ['config', 'include.path', included]);
      // Plain git: from 2.54 on, refs' own runner refuses such an include before this check sees it.
      const runner = { run: (_cmd: string, args: readonly string[]) => plainGit(dest, args) };

      await expect(
        ensureCheckoutOrigin(runner, { allowFileUrls: true, dest, expectedUrl: CONFIGURED_URL }),
      ).rejects.toThrow(/rewritten by the checkout itself/u);
    });
  });
});
