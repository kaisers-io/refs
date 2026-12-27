import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, symlink } from 'node:fs/promises';
import { canonicalPath } from '../../src/proc/canonical-path.ts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** `real/inner/`, its canonical path, and symlinks to it and to things that do not exist. */
const scene = async (): Promise<{ dir: string; real: string }> => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-canonical-'));
  await mkdir(join(dir, 'real', 'inner'), { recursive: true });
  await symlink(join(dir, 'real', 'inner'), join(dir, 'link'), 'junction');
  await symlink(join(dir, 'real', 'missing'), join(dir, 'absolute'), 'junction');
  await symlink(join(dir, 'loop'), join(dir, 'loop'), 'junction');
  return { dir, real: await realpath(join(dir, 'real')) };
};

describe('the canonical form of a path that may not exist', () => {
  it.each([
    ['an existing path', 'link', ['inner']],
    ['a missing path under a symlink', 'link/a/b', ['inner', 'a', 'b']],
    ['a symlink to something missing', 'absolute/x', ['missing', 'x']],
  ])('resolves %s', async (_what, path, expected) => {
    expect.hasAssertions();
    const { dir, real } = await scene();
    await expect(canonicalPath(`${dir}/${path}`)).resolves.toBe(join(real, ...expected));
  });

  it('takes a relative path from the current directory', async () => {
    expect.hasAssertions();
    const cwd = await realpath(process.cwd());
    await expect(canonicalPath('refs-no-such-entry')).resolves.toBe(
      join(cwd, 'refs-no-such-entry'),
    );
  });

  it('gives up on a symlink to itself and names the link', async () => {
    expect.hasAssertions();
    const { dir } = await scene();
    await expect(canonicalPath(join(dir, 'loop'))).resolves.toBe(join(await realpath(dir), 'loop'));
  });
});

// Windows resolves `..` as text, before it looks at any link.
describe.skipIf(process.platform === 'win32')('a symlink and ..', () => {
  it('lead to the parent of what the link names', async () => {
    expect.hasAssertions();
    const { dir, real } = await scene();
    await expect(canonicalPath(`${dir}/link/../a`)).resolves.toBe(join(real, 'a'));
  });

  it('end when they loop, without following every branch again', async () => {
    expect.hasAssertions();
    const { dir } = await scene();
    await symlink('a/../a', join(dir, 'a'));
    await expect(canonicalPath(join(dir, 'a'))).resolves.toContain(await realpath(dir));
  });

  it('are followed from the real directory the link lies in', async () => {
    expect.hasAssertions();
    const { dir, real } = await scene();
    await symlink('../missing', join(dir, 'real', 'inner', 'relative'));
    await expect(canonicalPath(join(dir, 'link', 'relative'))).resolves.toBe(join(real, 'missing'));
  });
});
