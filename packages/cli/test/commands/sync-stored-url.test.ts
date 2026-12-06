import { describe, expect, it } from 'vitest';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { runSyncJson, setupSyncedRef } from '../helpers/sync-support.ts';
import { withResetExitCode, withTempHome } from '../helpers/add-support.ts';
import type { CliContext } from '../../src/context.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { join } from 'node:path';
import { run } from '../../src/main.ts';

// A missing checkout is re-cloned from the url stored in config. That url is checked with the same
// rules `refs add` applies before git is asked to clone it, so a url written by hand (or by an
// older release) in a shape `add` now rejects never reaches `git clone`.

const LEGACY_URL = 'https:/example.com/owner/repo';
const LAST = -1;

/** Records every git subcommand the sync runs, passing each call through unchanged. */
const spyOnGit = (ctx: CliContext): string[] => {
  const subcommands: string[] = [];
  const real = ctx.runner;
  ctx.runner = {
    run: async (cmd, args, opts) => {
      subcommands.push(args.find((arg) => !arg.startsWith('-') && !arg.includes('=')) ?? '');
      return real.run(cmd, args, opts);
    },
  };
  return subcommands;
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/** Syncs after deleting the checkout; `rewrite` maps the stored url to what config should hold. */
const syncAfterDeletingCheckout = async (homeDir: string, rewrite?: (url: string) => string) => {
  const { added, ctx, home, stdout } = await setupSyncedRef(homeDir);
  if (rewrite !== undefined) {
    const config = await readFile(home.configPath, 'utf8');
    await writeFile(home.configPath, config.replace(added.entry.url, rewrite(added.entry.url)));
  }
  await rm(added.dest, { force: true, recursive: true });
  const subcommands = spyOnGit(ctx);
  const result = await runSyncJson(ctx, stdout, { refKeys: [added.key] });
  const item = result.data.results.find((entry) => entry.key === added.key);
  return { added, ctx, item, stdout, subcommands };
};

describe('refs sync: stored url of a missing checkout', () => {
  it(
    'is rejected before any clone when it lacks scheme://',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { added, ctx, item, stdout, subcommands } = await syncAfterDeletingCheckout(
            homeDir,
            () => LEGACY_URL,
          );
          expect(item?.status).toBe('failed');
          expect(item?.error).toMatch(/not a supported git url: expected scheme:\/\//u);
          expect(subcommands).not.toContain('clone');
          await expect(exists(added.dest)).resolves.toBe(false);
          await run(ctx, ['node', 'refs', 'list', '--json']);
          expect(stdout.at(LAST)).toContain(`"key":"${added.key}"`);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );

  it(
    'still re-clones a valid stored url',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { added, item, subcommands } = await syncAfterDeletingCheckout(homeDir);
          expect(item?.status).toBe('cloned');
          expect(subcommands).toContain('clone');
          await expect(exists(join(added.dest, '.git'))).resolves.toBe(true);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});

describe('refs sync: stored git+ url of a missing checkout', () => {
  it(
    'clones the canonical form',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { added, item } = await syncAfterDeletingCheckout(homeDir, (url) => `git+${url}`);
          expect(item?.status).toBe('cloned');
          await expect(exists(join(added.dest, '.git'))).resolves.toBe(true);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
