import {
  EXIT,
  checkoutPath,
  readConfig,
  resolveHome,
  withLock,
  zRefKey,
} from '@kaisers-io/refs-core';
import {
  REF_ENTRY,
  REF_KEY,
  parseSoleEnvelope,
  setupEditFixtureWithCheckout,
  setupEditFixtureWithManualClone,
} from '../helpers/edit-support.ts';
import { describe, expect, it } from 'vitest';
import { withResetExitCode, withTempHome } from '../helpers/add-support.ts';
import type { CliContext } from '../../src/context.ts';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { refLockName } from '../../src/commands/add-source.ts';
import { run } from '../../src/main.ts';
import { setTimeout } from 'node:timers/promises';

// `refs edit <ref> url <value>` writes to the checkout, so it answers to the same two rules as
// `refs sync`: only a checkout refs made, and only while holding the ref's lock.

const NEW_URL = 'https://github.com/acme/widget.git';
const LONGER_THAN_AN_EDIT_MS = 500;

const editUrl = (ctx: CliContext): Promise<unknown> =>
  run(ctx, ['node', 'refs', 'edit', REF_KEY, 'url', NEW_URL, '--json']);

const originOf = async (ctx: CliContext): Promise<string> => {
  const cwd = checkoutPath(resolveHome(ctx.env), zRefKey.parse(REF_KEY));
  const { stdout } = await ctx.runner.run('git', ['remote', 'get-url', 'origin'], { cwd });
  return stdout.trim();
};

const configuredUrl = async (ctx: CliContext): Promise<string | undefined> => {
  const config = await readConfig(resolveHome(ctx.env));
  return config.refs[REF_KEY]?.url;
};

describe('refs edit: url, a clone refs did not make', () => {
  it(
    'is refused, leaving its origin and the config as they were',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { ctx, stdout } = await setupEditFixtureWithManualClone(homeDir);
          const before = await originOf(ctx);

          await editUrl(ctx);

          expect(process.exitCode).toBe(EXIT.CONFLICT);
          expect(parseSoleEnvelope(stdout).error?.message).toMatch(/not refs-managed/u);
          await expect(originOf(ctx)).resolves.toBe(before);
          await expect(configuredUrl(ctx)).resolves.toBe(REF_ENTRY.url);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});

describe('refs edit: url, while another command holds the ref', () => {
  it(
    'waits before it writes to the checkout',
    async () => {
      expect.hasAssertions();
      await withResetExitCode(() =>
        withTempHome(async (homeDir) => {
          const { ctx } = await setupEditFixtureWithCheckout(homeDir);
          const before = await originOf(ctx);
          const held = await withLock(
            resolveHome(ctx.env),
            refLockName(zRefKey.parse(REF_KEY)),
            async () => {
              const edit = editUrl(ctx);
              await setTimeout(LONGER_THAN_AN_EDIT_MS);
              return { edit, origin: await originOf(ctx) };
            },
          );
          expect(held.origin).toBe(before);

          await held.edit;

          await expect(originOf(ctx)).resolves.toBe(NEW_URL);
          await expect(configuredUrl(ctx)).resolves.toBe(NEW_URL);
        }),
      );
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
