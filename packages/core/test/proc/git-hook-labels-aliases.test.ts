import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import type { RunResult } from '../../src/proc/runner.ts';
import { execFile } from 'node:child_process';
import { hookLabelArgs } from '../../src/proc/git-hook-labels.ts';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

// An include and the checkout can name one directory by two paths. The inventory has to refuse an
// include inside the checkout by either. `link` is a symlink to `real`, and refs works in one of
// them while the include names the other. Real git reads the configuration, as in
// `git-hook-labels.test.ts`.

const execGit = promisify(execFile);

type Scene = { dir: string; global: string };

const readerFor =
  (scene: Scene) =>
  async (args: readonly string[]): Promise<RunResult> => {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: scene.global, GIT_CONFIG_NOSYSTEM: '1' };
    const { stderr, stdout } = await execGit('git', [...args], { cwd: scene.dir, env }).catch(
      (error: unknown) => error as { stderr: string; stdout: string },
    );
    return { exitCode: stdout === '' ? 1 : 0, stderr, stdout };
  };

/** `real/`, `link` to it, `dangling` to a file the clone may create, and a config with `include`. */
const sceneIncluding = async (include: string): Promise<Scene> => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-hookalias-'));
  await mkdir(join(dir, 'real'));
  await symlink(join(dir, 'real'), join(dir, 'link'), 'junction');
  await symlink(join(dir, 'real', 'dest', 'planted'), join(dir, 'dangling'), 'junction');
  await symlink(join(dir, 'loop'), join(dir, 'loop'), 'junction');
  // `user/up/..` is the scene itself for the filesystem and `user` for anyone who reads it as text.
  await mkdir(join(dir, 'user'));
  await symlink(join(dir, 'real'), join(dir, 'user', 'up'), 'junction');
  const global = join(dir, 'gitconfig');
  await writeFile(global, `[include]\n\tpath = ${include}\n`);
  return { dir, global };
};

const cloneInto = async (include: string, dest: string): Promise<unknown> => {
  const scene = await sceneIncluding(include);
  const args = ['clone', '-q', '--', 'file:///x', join(scene.dir, dest)];
  return hookLabelArgs(readerFor(scene), { args });
};

const REFUSED = { refusal: expect.stringMatching(/inside the checkout/u) as string };

describe('an include that names the checkout by another path', () => {
  it.each([
    ['the clone goes through a symlink', 'real/dest/planted', 'link/dest'],
    ['the include goes through a symlink', 'link/dest/planted', 'real/dest'],
  ])('is refused when %s', async (_case, include, dest) => {
    expect.hasAssertions();
    await expect(cloneInto(include, dest)).resolves.toStrictEqual(REFUSED);
  });

  it('is refused for a command that runs in the checkout', async () => {
    expect.hasAssertions();
    const scene = await sceneIncluding('real/tracked');
    await writeFile(join(scene.dir, 'real', 'tracked'), '');
    const ctx = { args: ['status'], cwd: join(scene.dir, 'link') };
    await expect(hookLabelArgs(readerFor(scene), ctx)).resolves.toStrictEqual(REFUSED);
  });
});

// On Windows git itself refuses the dead symlink, and `..` is resolved as text.
describe.skipIf(process.platform === 'win32')(
  'an include that reaches the checkout by a link',
  () => {
    it.each([
      ['is a symlink to a missing file', 'dangling'],
      ['leaves a symlink through ..', 'user/up/../real/dest/planted'],
    ])('is refused when it %s', async (_case, include) => {
      expect.hasAssertions();
      await expect(cloneInto(include, 'real/dest')).resolves.toStrictEqual(REFUSED);
    });
  },
);

describe('an include that is not inside the checkout', () => {
  it('is still skipped when it is missing', async () => {
    expect.hasAssertions();
    await expect(cloneInto('real/other', 'link/dest')).resolves.toStrictEqual({ args: [] });
  });

  it('is refused as unreadable, without looping, when it is a symlink to itself', async () => {
    expect.hasAssertions();
    await expect(cloneInto('loop', 'link/dest')).resolves.toStrictEqual({
      refusal: expect.stringMatching(/reading the configuration failed/u) as string,
    });
  });
});
