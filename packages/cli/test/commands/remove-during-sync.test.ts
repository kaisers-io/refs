import { describe, expect, it, vi } from 'vitest';
import {
  duringFirstFetch,
  expectGone,
  removeElsewhere,
  withTwoRefs,
} from '../helpers/remove-during-sync-support.ts';
import { withLock, zRefKey } from '@kaisers-io/refs-core';
import type { Removal } from '../helpers/remove-during-sync-support.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { pathExists } from '../helpers/remove-fixture.ts';
import { refLockName } from '../../src/commands/add-source.ts';
import { runSyncJson } from '../helpers/sync-support.ts';

// `refs remove` and `refs sync` on the same ref at the same time, over real git. Whatever the
// interleaving, a removed ref must have no checkout, no config entry and no state entry left, and
// the other ref must be synced as if nothing had happened.
//
// `mkdir` is spied, not altered, to see a process being refused a lock; see
// `remove-contention.test.ts`.

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const actual = await importOriginal();
  const mkdirSpy = vi.fn<typeof actual.mkdir>(actual.mkdir);
  return { ...actual, mkdir: mkdirSpy as unknown as typeof actual.mkdir };
});

const POLL = { timeout: 10_000 };
/** One attempt acquires; a waiter that was refused has made at least two. */
const REFUSED_ATTEMPTS = 2;

const attemptsOnRefLock = ({ home, key }: Removal): number => {
  const lockDir = join(home.locksDir, refLockName(zRefKey.parse(key)));
  return vi.mocked(mkdir).mock.calls.filter(([path]) => path === lockDir).length;
};

/** Whether a sync started after `before` attempts has got as far as it can: refused the ref lock,
 * or let in, in which case it has cloned. */
const refusedOrCloned = async (removal: Removal, before: number): Promise<boolean> =>
  attemptsOnRefLock(removal) >= before + REFUSED_ATTEMPTS || (await pathExists(removal.dest));

describe('refs remove while refs sync runs', () => {
  it(
    'leaves nothing of a ref removed before sync reached it',
    async () => {
      expect.hasAssertions();
      await withTwoRefs(async ({ ctx, good, stdout }, removal) => {
        ctx.env['REFS_SYNC_CONCURRENCY'] = '1';
        duringFirstFetch(ctx, () => removeElsewhere(removal));

        const envelope = await runSyncJson(ctx, stdout, { refKeys: [good.key, removal.key] });

        expect(envelope.data.results).toMatchObject([
          { key: good.key, status: 'fresh' },
          { error: expect.stringContaining('was removed'), key: removal.key, status: 'failed' },
        ]);
        await expectGone(removal);
      });
    },
    SLOW_IO_TIMEOUT_MS,
  );
});

describe('refs sync while refs remove is between its two steps', () => {
  it(
    'waits, and brings nothing of the ref back',
    async () => {
      expect.hasAssertions();
      await withTwoRefs(async ({ ctx, stdout }, removal) => {
        // Holding the home lock stops the removal exactly between its two steps.
        const [removed, synced] = await withLock(removal.home, 'home', async () => {
          const removing = removeElsewhere(removal);
          await expect.poll(() => pathExists(removal.dest), POLL).toBe(false);
          const before = attemptsOnRefLock(removal);
          const syncing = runSyncJson(ctx, stdout, { refKeys: [removal.key] });
          await expect.poll(() => refusedOrCloned(removal, before), POLL).toBe(true);
          return [removing, syncing] as const;
        });

        await expect(removed).resolves.toMatchObject({ ok: true });
        await synced;
        await expectGone(removal);
      });
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
