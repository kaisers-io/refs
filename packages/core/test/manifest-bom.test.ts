import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { detectWorkspacePackagesDetailed } from '../src/workspaces.ts';
import { join } from 'node:path';
import { parseJsonManifest } from '../src/workspaces-parse.ts';
import { probePackageIdentity } from '../src/package-identity.ts';
import { readEntryPoints } from '../src/entry-points.ts';
import { tmpdir } from 'node:os';

const BOM = '\uFEFF';

const withTempRepo = async <Result>(fn: (repo: string) => Promise<Result>): Promise<Result> => {
  const repo = await mkdtemp(join(tmpdir(), 'refs-bom-'));
  try {
    return await fn(repo);
  } finally {
    await rm(repo, { force: true, recursive: true });
  }
};

const seedBomRepo = async (repo: string): Promise<void> => {
  const pkgDir = join(repo, 'packages', 'alpha');
  await mkdir(join(pkgDir, 'src'), { recursive: true });
  await writeFile(join(pkgDir, 'src', 'index.js'), 'export const x = 1;\n');
  await writeFile(
    join(repo, 'package.json'),
    `${BOM}${JSON.stringify({ name: 'root-bom', private: true, workspaces: ['packages/*'] })}`,
  );
  await writeFile(
    join(pkgDir, 'package.json'),
    `${BOM}${JSON.stringify({
      exports: { '.': './src/index.js' },
      name: '@bom/alpha',
      version: '1.0.0',
    })}`,
  );
};

describe('utf-8 bom handling in manifest readers', () => {
  it('strips one leading BOM and still rejects double-BOM or malformed JSON', () => {
    expect.hasAssertions();
    expect(parseJsonManifest(`${BOM}{"name":"ok"}`)).toStrictEqual({ name: 'ok' });
    expect(() => parseJsonManifest(`${BOM}${BOM}{"name":"bad"}`)).toThrow(SyntaxError);
    expect(() => parseJsonManifest(`${BOM}{broken`)).toThrow(SyntaxError);
  });

  it('detects BOM-prefixed root and workspace manifests and reads identity and entry points', async () => {
    expect.hasAssertions();
    await withTempRepo(async (repo) => {
      await seedBomRepo(repo);
      const scan = await detectWorkspacePackagesDetailed(repo);

      expect(scan.diagnostics).toStrictEqual([]);
      expect(scan.packages.map((pkg) => pkg.name)).toStrictEqual(['root-bom', '@bom/alpha']);
      await expect(
        probePackageIdentity(repo, 'packages/alpha', '@bom/alpha'),
      ).resolves.toStrictEqual({ kind: 'match' });
      await expect(
        readEntryPoints(join(repo, 'packages', 'alpha'), '@bom/alpha'),
      ).resolves.toMatchObject({ status: 'complete' });
    });
  });
});

describe('utf-8 bom handling in workspace detection', () => {
  it('reads the packages of a BOM-prefixed pnpm-workspace.yaml', async () => {
    expect.hasAssertions();
    await withTempRepo(async (repo) => {
      await mkdir(join(repo, 'packages', 'alpha'), { recursive: true });
      await writeFile(join(repo, 'pnpm-workspace.yaml'), `${BOM}packages:\n  - packages/*\n`);
      await writeFile(join(repo, 'package.json'), '{"name":"root"}');
      await writeFile(join(repo, 'packages', 'alpha', 'package.json'), '{"name":"alpha"}');

      const scan = await detectWorkspacePackagesDetailed(repo);

      expect(scan.packages.map((pkg) => pkg.name)).toStrictEqual(['root', 'alpha']);
    });
  });

  it('still says when it cannot read the packages of a BOM-prefixed pnpm-workspace.yaml', async () => {
    expect.hasAssertions();
    await withTempRepo(async (repo) => {
      await writeFile(join(repo, 'pnpm-workspace.yaml'), `${BOM}packages: &list\n  - packages/*\n`);
      await writeFile(join(repo, 'package.json'), '{"name":"root"}');

      const scan = await detectWorkspacePackagesDetailed(repo);

      expect(scan.diagnostics.map(({ kind }) => kind)).toContain('workspace_declaration_unparsed');
    });
  });

  it('still reports other malformed JSON manifests as manifest_unreadable', async () => {
    expect.hasAssertions();
    await withTempRepo(async (repo) => {
      await mkdir(join(repo, 'packages', 'broken'), { recursive: true });
      await writeFile(
        join(repo, 'package.json'),
        JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      );
      await writeFile(join(repo, 'packages', 'broken', 'package.json'), `${BOM}{not valid json`);

      const scan = await detectWorkspacePackagesDetailed(repo);

      expect(scan.diagnostics).toStrictEqual([
        { kind: 'manifest_unreadable', path: 'packages/broken' },
      ]);
    });
  });
});
