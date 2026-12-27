import { errnoCode, isGitCheckout } from '@kaisers-io/refs-core';
import { join, relative, sep } from 'node:path';
import { readdir, realpath, rm } from 'node:fs/promises';

// Deleting a checkout that has another ref's checkout inside it. `refs add` no longer lets such a
// pair come about, but homes from before that still hold them (see `ref-overlap.ts`), and a plain
// recursive delete of the outer one takes the inner one with it.

/** A path to leave alone, as segments relative to the directory being emptied. */
type KeptPath = readonly string[];

const ABSENT_CODES = new Set<unknown>(['ENOENT', 'ENOTDIR']);

/** Where `path` really is, or `undefined` when nothing is there. Any other failure is thrown: not
 * being able to look is no evidence that there is nothing to keep. */
const realPathOf = async (path: string): Promise<string | undefined> => {
  try {
    return await realpath(path);
  } catch (error) {
    if (ABSENT_CODES.has(errnoCode(error))) {
      return undefined;
    }
    throw error;
  }
};

/** The path of the checkout at `inner` relative to `dir`, as the filesystem spells it: a directory
 * the outer repository tracks as `Tools` is where a ref under `tools` lives if case is ignored.
 * `undefined` when there is no checkout to keep, such as for a ref not cloned yet, or when a
 * symlink puts it outside `dir`, where deleting `dir` does not reach. */
const keptPathOf = async (dir: string, inner: string): Promise<KeptPath | undefined> => {
  const [realDir, realInner] = [await realPathOf(dir), await realPathOf(inner)];
  if (realDir === undefined || realInner === undefined || !isGitCheckout(realInner)) {
    return undefined;
  }
  const segments = relative(realDir, realInner).split(sep);
  return segments[0] === '..' ? undefined : segments;
};

/** Which of the checkouts at `inner` exist inside `dir`. */
const keptPathsIn = async (dir: string, inner: readonly string[]): Promise<KeptPath[]> => {
  const found = await Promise.all(inner.map((path) => keptPathOf(dir, path)));
  return found.filter((path) => path !== undefined);
};

/** The kept paths that continue below `name`, each with that first segment taken off. */
const below = (kept: readonly KeptPath[], name: string): KeptPath[] =>
  kept.filter(([first]) => first === name).map((path) => path.slice(1));

const removeEntry = async (dir: string, name: string, kept: readonly KeptPath[]): Promise<void> => {
  const path = join(dir, name);
  const rest = below(kept, name);
  if (rest.some((segments) => segments.length === 0)) {
    return;
  }
  if (rest.length > 0) {
    await removeAround(path, rest);
    return;
  }
  await rm(path, { force: true, recursive: true });
};

/** Deletes everything in `dir` except the `kept` paths and the directories leading to them. Those
 * are real paths, so none of the directories entered here is a symlink. One entry after the other,
 * so that a failure leaves the rest alone. */
const removeAround = async (dir: string, kept: readonly KeptPath[]): Promise<void> => {
  const names = await readdir(dir);
  await names.reduce(async (previous, name) => {
    await previous;
    await removeEntry(dir, name, kept);
  }, Promise.resolve());
};

export { keptPathsIn, removeAround };
