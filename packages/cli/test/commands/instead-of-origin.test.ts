import {
  CONFIGURED_URL,
  OTHER_URL,
  originCheck,
  withMirroredRef,
} from '../helpers/mirrored-ref.ts';
import { describe, expect, it } from 'vitest';
import { gitFor, runSyncJson } from '../helpers/sync-support.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';

// A mirror or an ssh rewrite in the user's git config (`url.<mirror>.insteadOf`), against real git:
// it decides where git fetches from and must not decide which repository a checkout is.

const SUITE_OPTS = { timeout: SLOW_IO_TIMEOUT_MS };

describe('a ref whose url the user rewrites with insteadOf', SUITE_OPTS, () => {
  it('can be added and synced', async () => {
    expect.hasAssertions();
    await withMirroredRef(async (added) => {
      const synced = await runSyncJson(added.ctx, added.stdout, { refKeys: [] });

      expect(synced).toMatchObject({ data: { results: [{ status: 'fresh' }] }, ok: true });
    });
  });

  it.each([
    ['another stored origin', ['config', 'remote.origin.url', OTHER_URL], /someone\/else/u],
    ['no origin', ['remote', 'remove', 'origin'], /no origin remote/u],
    [
      'several origin urls',
      ['config', '--add', 'remote.origin.url', OTHER_URL],
      /several origin urls/u,
    ],
    [
      'a rewrite in its own config',
      ['config', `url.${OTHER_URL}.insteadOf`, CONFIGURED_URL],
      /rewritten by the checkout itself/u,
    ],
    [
      'a rewrite in its config.worktree',
      ['config', '--file', '.git/config.worktree', `url.${OTHER_URL}.insteadOf`, CONFIGURED_URL],
      /rewritten by the checkout itself/u,
    ],
  ])('still refuses a checkout with %s', async (_what, change, message) => {
    expect.hasAssertions();
    await withMirroredRef(async (added) => {
      await expect(originCheck(added)).resolves.toBeUndefined();
      await gitFor(added.dest, change);

      await expect(originCheck(added)).rejects.toThrow(message);
    });
  });
});
