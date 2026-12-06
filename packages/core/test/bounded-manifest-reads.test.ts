import { addPackage, freshRepo, writeJson } from './helpers/workspace-fixture.ts';
import { describe, expect, it } from 'vitest';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { MANIFEST_MAX_BYTES } from '../src/fs-bounded-read.ts';
import { detectWorkspacePackagesDetailed } from '../src/workspaces.ts';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { probePackageIdentity } from '../src/package-identity.ts';
import { readEntryPoints } from '../src/entry-points.ts';
import { scanIsReliable } from '../src/workspaces-patterns.ts';

// Manifests and declarations come from checkouts refs does not control. One oversized file,
// symlinked under many candidate directories, used to be read in full once per link and per pass,
// concurrently. Over the cap a manifest is reported unreadable — never silently absent, because a
// missing declared package would read as a removal.

const PROMPT_MS = 5000;

/** Valid JSON naming `name`, exactly `bytes` long. */
const manifestOfSize = (name: string, bytes: number): string => {
  const head = `{"name":"${name}","version":"1.0.0","pad":"`;
  const tail = '"}';
  return `${head}${'x'.repeat(bytes - head.length - tail.length)}${tail}`;
};

const writeManifest = (path: string, name: string, bytes = MANIFEST_MAX_BYTES + 1): void => {
  // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
  writeFileSync(path, manifestOfSize(name, bytes));
};

/** `packages/<name>/package.json` as a symlink to `target`, for each name. */
const linkManifests = (repo: string, target: string, names: readonly string[]): void => {
  for (const name of names) {
    // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
    mkdirSync(join(repo, 'packages', name), { recursive: true });
    // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
    symlinkSync(target, join(repo, 'packages', name, 'package.json'));
  }
};

describe('an oversized workspace manifest', () => {
  it('is reported unreadable at every link to it, while normal packages are found', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeJson(join(repo, 'package.json'), { name: 'mono', workspaces: ['packages/*'] });
    addPackage(repo, 'packages/ok', { name: 'ok', version: '1.0.0' });
    writeManifest(join(repo, 'big.json'), 'big');
    linkManifests(repo, join(repo, 'big.json'), ['a', 'b', 'c']);
    const scan = await detectWorkspacePackagesDetailed(repo);
    expect(scan.packages.map((pkg) => pkg.name)).toStrictEqual(['mono', 'ok']);
    expect(scan.diagnostics).toStrictEqual(
      ['a', 'b', 'c'].map((name) => ({ kind: 'manifest_unreadable', path: `packages/${name}` })),
    );
    expect(scanIsReliable(scan)).toBe(false);
  });

  it('makes an oversized root declaration unreadable, not absent', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeManifest(join(repo, 'package.json'), 'mono');
    const scan = await detectWorkspacePackagesDetailed(repo);
    expect(scan.diagnostics).toContainEqual({
      file: 'package.json',
      kind: 'workspace_file_unreadable',
    });
    expect(scanIsReliable(scan)).toBe(false);
  });
});

describe('an oversized manifest under verification', () => {
  it('makes identity verification unreadable, not a mismatch', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeManifest(join(repo, 'package.json'), 'big');
    await expect(probePackageIdentity(repo, '.', 'big')).resolves.toStrictEqual({
      kind: 'unreadable',
      reason: 'EFBIG',
    });
  });

  it('makes entry points unverifiable', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeManifest(join(repo, 'package.json'), 'big');
    await expect(readEntryPoints(repo, 'big')).resolves.toStrictEqual({
      entries: [],
      manifest: 'package.json',
      reason: 'EFBIG',
      status: 'unverifiable',
    });
  });

  it('still reads a manifest exactly at the cap', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeManifest(join(repo, 'package.json'), 'edge', MANIFEST_MAX_BYTES);
    await expect(probePackageIdentity(repo, '.', 'edge')).resolves.toStrictEqual({ kind: 'match' });
  });
});

describe.skipIf(process.platform === 'win32')('a manifest that is not a regular file', () => {
  it(
    'reports a FIFO candidate unreadable without waiting for a writer',
    async () => {
      expect.hasAssertions();
      const repo = freshRepo();
      writeJson(join(repo, 'package.json'), { workspaces: ['packages/*'] });
      // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
      mkdirSync(join(repo, 'packages', 'f'), { recursive: true });
      // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
      execFileSync('mkfifo', [join(repo, 'packages', 'f', 'package.json')]);
      const scan = await detectWorkspacePackagesDetailed(repo);
      expect(scan.diagnostics).toStrictEqual([{ kind: 'manifest_unreadable', path: 'packages/f' }]);
    },
    PROMPT_MS,
  );
});
