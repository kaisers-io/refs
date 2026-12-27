import { describe, expect, it } from 'vitest';
import { lchmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { resolveInstalled } from '../../src/commands/resolve-installed.ts';
import { tmpdir } from 'node:os';

const NO_ACCESS = 0o000;
const ROOT_UID = 0;
const SUPPORTS_LCHMOD = process.platform === 'darwin' && process.getuid?.() !== ROOT_UID;

const exec = promisify(execFile);

const withScratch = async <Result>(fn: (root: string) => Promise<Result>): Promise<Result> => {
  const root = await mkdtemp(join(tmpdir(), 'refs-installed-symlink-'));
  try {
    return await fn(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const writePkg = async (root: string, name: string, version: string): Promise<void> => {
  const dir = join(root, 'node_modules', ...name.split('/'));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version }));
  await writeFile(join(dir, 'index.js'), `module.exports = ${JSON.stringify(version)};\n`);
};

const seedSymlinkedProject = async (root: string): Promise<string> => {
  await writePkg(join(root, 'outer'), 'demo-pkg', '2.0.0');
  await writePkg(join(root, 'real'), 'demo-pkg', '1.0.0');
  const realApp = join(root, 'real', 'app');
  await mkdir(realApp, { recursive: true });
  await writeFile(join(realApp, 'probe.cjs'), 'console.log(require("demo-pkg"));\n');
  const linkedApp = join(root, 'outer', 'linked-app');
  await symlink(realApp, linkedApp);
  return linkedApp;
};

// Node resolves a module's real path before walking up for `node_modules` (default behaviour,
// without `--preserve-symlinks`). When `--project` reaches a directory through a symlink, walking
// from the lexical path instead reads the symlink's parent `node_modules` and reports a different
// version than the one Node actually loads.
describe.skipIf(process.platform === 'win32')(
  'resolveInstalled through a symlinked project directory',
  () => {
    it('matches Node resolution instead of walking the lexical symlink parent', async () => {
      expect.hasAssertions();
      await withScratch(async (root) => {
        const linkedApp = await seedSymlinkedProject(root);
        const { stdout } = await exec(process.execPath, [join(linkedApp, 'probe.cjs')]);
        const nodeVersion = stdout.trim();
        const refsResult = await resolveInstalled(linkedApp, 'demo-pkg');

        expect(nodeVersion).toBe('1.0.0');
        expect(refsResult).toMatchObject({ status: 'found', version: nodeVersion });
      });
    });

    it('keeps the same answer for an ordinary unlinked project directory', async () => {
      expect.hasAssertions();
      await withScratch(async (root) => {
        await writePkg(join(root, 'plain'), 'demo-pkg', '2.0.0');
        const app = join(root, 'plain', 'app');
        await mkdir(app, { recursive: true });

        await expect(resolveInstalled(app, 'demo-pkg')).resolves.toMatchObject({
          status: 'found',
          version: '2.0.0',
        });
      });
    });

    it.skipIf(!SUPPORTS_LCHMOD)('claims no version when the link cannot be read', async () => {
      expect.hasAssertions();
      await withScratch(async (root) => {
        const linkedApp = await seedSymlinkedProject(root);
        await lchmod(linkedApp, NO_ACCESS);

        await expect(resolveInstalled(linkedApp, 'demo-pkg')).resolves.toStrictEqual({
          reason: 'project_unreadable',
          status: 'unverifiable',
        });
      });
    });
  },
);
