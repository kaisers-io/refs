import type { Config, RefKey } from '@kaisers-io/refs-core';
import { FakeRunner, RefsError, SpawnRunner } from '@kaisers-io/refs-core';
import { describe, expect, it } from 'vitest';
import { expectStoredOrigin } from '../helpers/stored-origin.ts';
import { requireCheckout } from '../../src/commands/ref-context.ts';
import { resolveCheckoutHead } from '../../src/commands/add-checkout-guards.ts';
import { routeQuery } from '../../src/commands/resolve-route.ts';

// Recovery messages that end in a command are commands someone runs. A ref key and a package name
// are both permitted to carry `$()`, `;`, `|` and quotes — SAFE_SEGMENT is a filesystem-containment
// alphabet, not a shell one — so the value has to be quoted before it is printed. These tests take
// the clause the CLI printed and hand it to a real `/bin/sh`, because that is the only thing that
// answers whether the printed line survives word splitting. A hand-built argv would not: it passes
// a metacharacter straight through as one element and hides exactly the bug.

const HOSTILE = String.raw`evil$(touch /dev/null);x'y`;
const HOSTILE_KEY = `example.com/o/${HOSTILE}` as RefKey;
const SUCCESS = 0;
const NOT_FOUND = -1;
const runner = new SpawnRunner();

/** Everything the message put after `marker`, i.e. the part presented as a command. */
const clauseAfter = (message: string, marker: string): string => {
  const at = message.indexOf(marker);
  expect(at, `expected the message to contain '${marker}': ${message}`).toBeGreaterThan(NOT_FOUND);
  return message.slice(at + marker.length).split(', then ')[0] ?? '';
};

/** Runs the printed clause through a real shell with `refs` replaced by a program that echoes its
 * argv one element per line, and returns those elements. */
const argvFromShell = async (clause: string): Promise<string[]> => {
  const line = clause.replace(/^refs /u, String.raw`printf '%s\n' `);
  const result = await runner.run('sh', ['-c', line]);
  expect(result.exitCode, `shell rejected the printed clause: ${result.stderr}`).toBe(SUCCESS);
  return result.stdout.split('\n').filter((part) => part !== '');
};

const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof RefsError) {
      return error.message;
    }
    throw error;
  }
  throw new Error('expected the guard to throw');
};

const entry = (packages: Record<string, { description: string; path: string }>): unknown => ({
  default_branch: 'main',
  description: 'd',
  packages,
  url: 'https://example.com/o/r',
});

const configWith = (refs: Record<string, unknown>): Config =>
  ({ meta: { schema_version: 1 }, refs }) as unknown as Config;

/** `resolveCheckoutHead` with its first two guards satisfied and `rev-parse HEAD` failing, for a
 * ref config holds (`sync`) unless `configured` says otherwise (`add` finalizing). */
const corruptCheckoutMessage = async (key: RefKey, configured = true): Promise<string> => {
  const hooksDir = '/refs-home/hooks';
  const fake = new FakeRunner();
  expectStoredOrigin(fake, 'https://example.com/o/r');
  fake.expect('git config --local core.hooksPath', { stdout: `${hooksDir}\n` });
  fake.expect('git rev-parse HEAD', { exitCode: 1, stderr: 'fatal: bad revision' });
  const failed: unknown = await resolveCheckoutHead(fake, {
    allowFileUrls: false,
    configured,
    dest: '/refs-home/sources/x',
    expectedUrl: 'https://example.com/o/r',
    hooksDir,
    key,
  }).catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(RefsError);
  return (failed as RefsError).message;
};

describe('recovery commands naming a ref key', () => {
  it('quotes the key in the missing-checkout remedy', async () => {
    expect.hasAssertions();
    const message = messageOf(() => {
      requireCheckout('/nonexistent/checkout', HOSTILE_KEY);
    });
    await expect(argvFromShell(clauseAfter(message, 'run: '))).resolves.toStrictEqual([
      'sync',
      HOSTILE_KEY,
    ]);
  });

  it('quotes the key in the corrupt-checkout remedy', async () => {
    expect.hasAssertions();
    const message = await corruptCheckoutMessage(HOSTILE_KEY);
    await expect(argvFromShell(clauseAfter(message, 'run: '))).resolves.toStrictEqual([
      'remove',
      HOSTILE_KEY,
    ]);
  });

  it('quotes the key in the no-matching-package remedy', async () => {
    expect.hasAssertions();
    const config = configWith({ [HOSTILE_KEY]: entry({ other: { description: 'd', path: '.' } }) });
    const message = messageOf(() =>
      routeQuery(config, 'nope', { allowFileUrls: false, ref: HOSTILE_KEY }),
    );
    await expect(argvFromShell(clauseAfter(message, 'inspect: '))).resolves.toStrictEqual([
      'show',
      HOSTILE_KEY,
      '--packages',
      '--json',
    ]);
  });
});

describe('the corrupt-checkout remedy', () => {
  it('names the url in the dry-run that follows, not a <source> placeholder', async () => {
    expect.hasAssertions();
    const message = await corruptCheckoutMessage(HOSTILE_KEY);
    await expect(argvFromShell(clauseAfter(message, ', then '))).resolves.toStrictEqual([
      'add',
      'https://example.com/o/r',
      '--dry-run',
      '--json',
    ]);
  });

  it('clears a ref still being added by removing its checkout, which `refs remove` cannot', async () => {
    expect.hasAssertions();
    const message = await corruptCheckoutMessage(HOSTILE_KEY, false);
    // Compared as text: run through a shell, this clause would delete the path.
    expect(clauseAfter(message, 'run: ')).toBe("rm -rf -- '/refs-home/sources/x'");
  });
});

describe('recovery command naming a package', () => {
  it('quotes the name and names a real ref rather than a placeholder', async () => {
    expect.hasAssertions();
    const config = configWith({
      'example.com/o/one': entry({ [HOSTILE]: { description: 'd', path: '.' } }),
      'example.com/o/two': entry({ [HOSTILE]: { description: 'd', path: '.' } }),
    });
    const message = messageOf(() => routeQuery(config, HOSTILE, { allowFileUrls: false }));
    await expect(argvFromShell(clauseAfter(message, 'pick one with: '))).resolves.toStrictEqual([
      'resolve',
      '--json',
      '--ref=example.com/o/one',
      HOSTILE,
    ]);
  });

  it('keeps a name beginning with `-` a positional rather than an option', async () => {
    expect.hasAssertions();
    const config = configWith({
      'example.com/o/one': entry({ '-dashpkg': { description: 'd', path: '.' } }),
      'example.com/o/two': entry({ '-dashpkg': { description: 'd', path: '.' } }),
    });
    const message = messageOf(() => routeQuery(config, '-dashpkg', { allowFileUrls: false }));
    await expect(argvFromShell(clauseAfter(message, 'pick one with: '))).resolves.toStrictEqual([
      'resolve',
      '--json',
      '--ref=example.com/o/one',
      '--',
      '-dashpkg',
    ]);
  });

  it('offers no command for a name with a line break, and keeps the message one line', () => {
    expect.hasAssertions();
    const name = 'x\nrefs: forged line';
    const config = configWith({
      'example.com/o/one': entry({ [name]: { description: 'd', path: '.' } }),
      'example.com/o/two': entry({ [name]: { description: 'd', path: '.' } }),
    });
    const message = messageOf(() => routeQuery(config, name, { allowFileUrls: false }));
    expect(message).not.toContain('\n');
    expect(message).not.toContain('refs resolve');
    expect(message).toContain('pick one with --ref');
  });
});

describe('recovery command for a repository url no ref tracks', () => {
  it('prints a dry-run of that url rather than a <url> placeholder', async () => {
    expect.hasAssertions();
    const url = 'https://example.com/o/untracked';
    const message = messageOf(() => routeQuery(configWith({}), url, { allowFileUrls: false }));
    await expect(argvFromShell(clauseAfter(message, 'to track it: '))).resolves.toStrictEqual([
      'add',
      url,
      '--dry-run',
      '--json',
    ]);
  });
});
