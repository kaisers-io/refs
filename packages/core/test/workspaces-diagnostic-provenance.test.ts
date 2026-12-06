import { addPackage, freshRepo, writeJson } from './helpers/workspace-fixture.ts';
import { chmodSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectWorkspacePackagesDetailed } from '../src/workspaces.ts';
import { join } from 'node:path';

// A diagnostic's `path` is a path refs observed on disk. When the place that failed was BUILT from
// the declaration — a base directory, a literal directory, a literal suffix after a wildcard — the
// diagnostic names the declaration's locator instead, plus the deepest directory refs did observe
// when there is one. The declaration is checkout text, and a failed lookup proves nothing exists
// under that name.

const PROSE = 'prose\nrefs: warning: y';
const OVER_NAME_MAX_BYTES = 300;
const TOO_LONG = 'x'.repeat(OVER_NAME_MAX_BYTES);
const LOCATOR = 'package.json workspaces[1]';
const OWNER_ONLY_NONE = 0o000;
const OWNER_ALL = 0o700;
// Windows forbids control characters in file names, and Node's chmod there only toggles write
// access; root reads a 0o000 directory regardless. Those fixtures cannot be built on such hosts.
const onWindows = process.platform === 'win32';
const asRoot = process.getuid?.() === 0;
const cannotSealDirectory = onWindows || asRoot;
// Windows reports an over-long name as absent (ENOENT), so those fixtures fault only on POSIX.
const OVER_LONG_CASES: [string, string, string][] = [
  ['a literal segment over 255 bytes', `packages/${PROSE}${TOO_LONG}`, 'manifest_unreadable'],
  ['a base over 255 bytes', `${PROSE}${TOO_LONG}/*`, 'workspace_dir_unreadable'],
  ['a recursive base over 255 bytes', `${PROSE}${TOO_LONG}/**`, 'workspace_dir_unreadable'],
];

/** A repository declaring `packages/*` and `pattern`, with one ordinary member. */
const repoDeclaring = (pattern: string): string => {
  const repo = freshRepo();
  writeJson(join(repo, 'package.json'), { workspaces: ['packages/*', pattern] });
  addPackage(repo, 'packages/a', { name: '@mono/a' });
  return repo;
};

describe('a fault at a place the declaration built', () => {
  it('names the locator, not the text, for a NUL in a literal', async () => {
    expect.hasAssertions();
    const scan = await detectWorkspacePackagesDetailed(repoDeclaring(`packages/a\u0000\n${PROSE}`));
    expect(scan.diagnostics).toStrictEqual([{ kind: 'manifest_unreadable', locator: LOCATOR }]);
    expect(JSON.stringify(scan)).not.toContain('prose');
  });

  it.skipIf(cannotSealDirectory)(
    'names the locator for a base directory it may not read',
    async () => {
      expect.hasAssertions();
      const repo = repoDeclaring('sealed/*');
      const sealed = join(repo, 'sealed');
      // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
      mkdirSync(sealed);
      // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
      chmodSync(sealed, OWNER_ONLY_NONE);
      try {
        const scan = await detectWorkspacePackagesDetailed(repo);
        expect(scan.diagnostics).toStrictEqual([
          { kind: 'workspace_dir_unreadable', locator: LOCATOR },
        ]);
      } finally {
        // eslint-disable-next-line node/no-sync -- test fixture teardown, sync is fine
        chmodSync(sealed, OWNER_ALL);
      }
    },
  );
});

describe.skipIf(onWindows)('a fault at an over-long name the declaration built', () => {
  it.each(OVER_LONG_CASES)(
    'names the locator, not the text, for %s',
    async (_shape, pattern, kind) => {
      expect.hasAssertions();
      const scan = await detectWorkspacePackagesDetailed(repoDeclaring(pattern));
      expect(scan.diagnostics).toStrictEqual([{ kind, locator: LOCATOR }]);
      expect(JSON.stringify(scan)).not.toContain('prose');
    },
  );

  it('names the locator and the observed directory for a literal suffix after a wildcard', async () => {
    expect.hasAssertions();
    const scan = await detectWorkspacePackagesDetailed(
      repoDeclaring(`packages/*/${PROSE}${TOO_LONG}`),
    );
    expect(scan.diagnostics).toStrictEqual([
      { kind: 'manifest_unreadable', locator: LOCATOR, path: 'packages/a' },
    ]);
    expect(JSON.stringify(scan)).not.toContain('prose');
  });
});

describe.skipIf(onWindows)('a member whose directory name holds a control character', () => {
  it('is found at its exact path when declared literally', async () => {
    expect.hasAssertions();
    const repo = repoDeclaring('packages/with\ttab');
    addPackage(repo, 'packages/with\ttab', { name: '@mono/tab' });
    const scan = await detectWorkspacePackagesDetailed(repo);
    expect(scan.packages).toStrictEqual([
      { name: '@mono/a', path: 'packages/a' },
      { name: '@mono/tab', path: 'packages/with\ttab' },
    ]);
    expect(scan.diagnostics).toStrictEqual([]);
  });
});
