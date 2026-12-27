import {
  DEEP,
  INNER,
  OUTER,
  SIBLING,
  entryFor,
  pathOf,
  refs,
  treeOf,
  withSetup,
} from '../helpers/ref-overlap-support.ts';
import { describe, expect, it } from 'vitest';
import { dirname, join, sep } from 'node:path';
import { markCheckoutPresent, seedConfig } from '../helpers/ref-fixtures.ts';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';

// `refs remove` on a ref whose checkout has another ref's inside it.

const DEEP_REMAINING = [
  'tools',
  'tools/deep',
  'tools/deep/inner',
  'tools/deep/inner/.git',
  'tools/deep/inner/.git/config',
  'tools/deep/inner/source.txt',
];

describe('refs remove: a ref with another ref inside its checkout', () => {
  it.each([
    [INNER, ['soong', 'soong/.git', 'soong/.git/config', 'soong/source.txt']],
    [DEEP, DEEP_REMAINING],
  ])('keeps the checkout of %s and nothing else', async (inner, remaining) => {
    expect.hasAssertions();
    await withSetup([OUTER, inner, SIBLING], async (fixture) => {
      const outer = pathOf(fixture.home, OUTER);
      await mkdir(join(outer, 'tools', 'other'), { recursive: true });

      const envelope = await refs(fixture, 'remove', OUTER);

      expect(envelope).toMatchObject({ data: { key: OUTER, removed_checkout: true }, ok: true });
      await expect(treeOf(outer)).resolves.toStrictEqual(remaining);
      await expect(treeOf(pathOf(fixture.home, SIBLING))).resolves.toContain('source.txt');
    });
  });

  it.each([
    ['outer', OUTER, DEEP],
    ['inner', DEEP, OUTER],
  ])('leaves nothing behind once both are removed, %s first', async (_case, first, second) => {
    expect.hasAssertions();
    await withSetup([OUTER, DEEP], async (fixture) => {
      await refs(fixture, 'remove', first);
      await refs(fixture, 'remove', second);

      await expect(treeOf(fixture.home.sourcesDir)).resolves.toStrictEqual([]);
    });
  });
});

describe('refs remove: an inner ref whose checkout is not there', () => {
  it('leaves nothing in its place, so that it can be cloned again', async () => {
    expect.hasAssertions();
    await withSetup([OUTER], async (fixture) => {
      const { home } = fixture;
      // The outer repository tracks files of its own where the inner checkout would be.
      await mkdir(pathOf(home, INNER));
      await writeFile(join(pathOf(home, INNER), 'tracked.txt'), 'outer');
      await seedConfig(home, { [INNER]: entryFor(INNER), [OUTER]: entryFor(OUTER) });

      await refs(fixture, 'remove', OUTER);

      await expect(treeOf(home.sourcesDir)).resolves.toStrictEqual([]);
    });
  });
});

describe('refs remove: an inner checkout under a directory spelled in another case', () => {
  it('keeps the checkout', async () => {
    expect.hasAssertions();
    await withSetup([OUTER], async (fixture) => {
      const { home } = fixture;
      // On a case-sensitive filesystem these are two directories, and only the outer's own one goes.
      await mkdir(join(pathOf(home, OUTER), 'Tools'));
      await markCheckoutPresent(pathOf(home, DEEP));
      await seedConfig(home, { [DEEP]: entryFor(DEEP), [OUTER]: entryFor(OUTER) });

      await refs(fixture, 'remove', OUTER);

      const gitDir = join(pathOf(home, DEEP), '.git');
      await expect(treeOf(gitDir)).resolves.toStrictEqual(['config']);
    });
  });
});

const linkTo = async (target: string, path: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await symlink(target, path);
};

// Creating a symlink needs a privilege on Windows.
describe.skipIf(sep === '\\')('refs remove: symlinks around an inner checkout', () => {
  it.each([
    ['on the way to it', [OUTER, 'tools'], ['deep', 'inner']],
    ['in place of the outer checkout', [OUTER], ['tools', 'deep', 'inner']],
  ])('removes a link %s and not what it points at', async (_case, link, inside) => {
    expect.hasAssertions();
    await withSetup([], async (fixture) => {
      const { home } = fixture;
      // Under `sources/`: a link that leads out of it is refused before anything is deleted.
      const target = join(home.sourcesDir, 'elsewhere.test', 'other');
      await markCheckoutPresent(join(target, ...inside));
      const before = await treeOf(target);
      await linkTo(target, join(home.sourcesDir, ...link));
      await seedConfig(home, { [DEEP]: entryFor(DEEP), [OUTER]: entryFor(OUTER) });

      await refs(fixture, 'remove', OUTER);

      await expect(readdir(home.sourcesDir)).resolves.toStrictEqual(['elsewhere.test']);
      await expect(treeOf(target)).resolves.toStrictEqual(before);
    });
  });
});
