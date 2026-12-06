import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { SpawnRunner } from '@kaisers-io/refs-core';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Built once per run by `vitest.global-setup.ts`, so this is the bundle that ships, never a stale one.
const BUNDLE = fileURLToPath(new URL('../../dist/refs.mjs', import.meta.url));
const EXECUTABLE = 0o755;
const LAST = -1;

// GIT_SSH_COMMAND points at a script that records any invocation.
const sshLogger = async (dir: string): Promise<{ command: string; log: string }> => {
  const log = join(dir, 'ssh.log');
  const command = join(dir, 'ssh.sh');
  await writeFile(command, `#!/bin/sh\necho "$@" >> '${log}'\nexit 1\n`, { mode: EXECUTABLE });
  return { command, log };
};

const refsBundle = async (env: NodeJS.ProcessEnv, args: string[]): Promise<unknown> => {
  const result = await new SpawnRunner({ env }).run(process.execPath, [BUNDLE, ...args]);
  return JSON.parse(result.stdout.trim().split('\n').at(LAST) ?? '{}');
};

const withScratchDir = async (body: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-scheme-sep-'));
  try {
    await body(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

describe('refs add with a url that lacks scheme://', () => {
  it(
    'is a validation error, and neither ssh nor a checkout directory is touched',
    async () => {
      expect.hasAssertions();
      await withScratchDir(async (dir) => {
        const ssh = await sshLogger(dir);
        const env = { ...process.env, GIT_SSH_COMMAND: ssh.command, REFS_HOME: join(dir, 'h') };
        await refsBundle(env, ['init', '--json']);
        const args = ['add', 'https:/github.com/owner/repo', '--dry-run', '--json'];
        await expect(refsBundle(env, args)).resolves.toMatchObject({
          error: { code: 'validation' },
          ok: false,
        });
        // eslint-disable-next-line node/no-sync -- a single existence probe
        expect(existsSync(ssh.log)).toBe(false);
        await expect(readdir(join(dir, 'h', 'sources'))).resolves.toStrictEqual([]);
      });
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
