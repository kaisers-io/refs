import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { readlink, realpath } from 'node:fs/promises';

// `realpath` for a path that may not exist yet, such as the destination of a clone or a file the
// clone is about to create.

// More links than any system follows before it gives up on a path.
const MAX_LINKS = 40;

// Joined as text, not with `join`: that would drop `link/..`, which leads to the parent of what the
// link names, not back to where the link is. (On Windows it does lead back, for every program.)
const under = (dir: string, path: string): string =>
  isAbsolute(path) ? path : `${dir}${sep}${path}`;

const linkTarget = async (path: string): Promise<string | undefined> => {
  try {
    return await readlink(path);
  } catch {
    return undefined;
  }
};

/** `links` holds one entry per link that may still be followed. The whole walk draws on the same one:
 * a limit per branch would let a loop through `..` double the work with every link. */
const resolveFrom = async (path: string, links: Iterator<number>): Promise<string> => {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) {
      return path;
    }
    const dir = await resolveFrom(parent, links);
    const inDir = join(dir, basename(path));
    const target = await linkTarget(inDir);
    return target === undefined || links.next().done === true
      ? inDir
      : resolveFrom(under(dir, target), links);
  }
};

/** `path` with the symlinks in its existing part resolved, and the rest appended as written. A link
 * to something missing is followed too: whatever creates its target creates what the link names. */
const canonicalPath = (path: string): Promise<string> =>
  resolveFrom(under(process.cwd(), path), Array.from({ length: MAX_LINKS }).keys());

export { canonicalPath };
