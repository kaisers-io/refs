import { describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

// Through the built CLI in an empty directory of its own, because what must not happen is a write to
// the current directory, by any command.

const BIN = join(import.meta.dirname, '../bin/refs.mjs');
const REF = 'github.com/acme/widget';
const VALIDATION_EXIT_CODE = 3;

const COMMANDS = [
  ['init'],
  ['add', 'https://github.com/acme/widget', '--dry-run'],
  ['list'],
  ['show', REF],
  ['resolve', 'widget'],
  ['sync'],
  ['edit', REF, 'description', 'x'],
  ['tag', REF, '1.0.0'],
  ['remove', REF],
  ['migrate'],
  ['doctor'],
];

describe('an empty REFS_HOME', () => {
  it.each(COMMANDS)('is refused by refs %s, which writes nothing', async (...args) => {
    expect.hasAssertions();
    const cwd = await mkdtemp(join(tmpdir(), 'refs-empty-home-'));
    try {
      const refused = promisify(execFile)(process.execPath, [BIN, ...args, '--json'], {
        cwd,
        env: { ...process.env, REFS_HOME: '' },
      });

      await expect(refused).rejects.toMatchObject({
        code: VALIDATION_EXIT_CODE,
        stdout: expect.stringContaining('REFS_HOME is set but empty'),
      });
      await expect(readdir(cwd)).resolves.toStrictEqual([]);
    } finally {
      await rm(cwd, { force: true, recursive: true });
    }
  });

  it('is refused by refs add --proposal - without waiting for a proposal', async () => {
    expect.hasAssertions();
    // stdin stays open: a command that reads it first never ends, and the test times out.
    const child = spawn(process.execPath, [BIN, 'add', '--proposal', '-', '--json'], {
      env: { ...process.env, REFS_HOME: '' },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    try {
      const [code]: unknown[] = await once(child, 'close');
      expect(code).toBe(VALIDATION_EXIT_CODE);
    } finally {
      child.kill();
    }
  });
});
