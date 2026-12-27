import type { Config, RefKey, RefsHome } from '@kaisers-io/refs-core';
import { conflictError, isGitCheckout, readState, zRefKey } from '@kaisers-io/refs-core';
import { join } from 'node:path';

// Ref keys map one-to-one onto directories under `sources/`, so a key that is a segment prefix of
// another (`host/platform/build` and `host/platform/build/soong`, both real repositories) puts one
// checkout inside the other. git then reports the inner one as an untracked change of the outer,
// and deleting the outer deletes both. refs does not keep such a pair: `add` refuses it, and
// `remove` and `doctor` deal with the pairs an earlier version let in.

const isInside = (inner: string, outer: string): boolean => inner.startsWith(`${outer}/`);

/** Every configured ref whose checkout lies inside `key`'s. */
const refsInside = (config: Config, key: string): RefKey[] =>
  Object.keys(config.refs)
    .filter((other) => isInside(other, key))
    .toSorted()
    .map((other) => zRefKey.parse(other));

/** Every proper prefix of `key`, shortest first. */
const ancestorKeys = (key: string): string[] => {
  const segments = key.split('/');
  return segments.slice(1).map((_segment, index) => segments.slice(0, index + 1).join('/'));
};

/** The configured ref whose checkout `key`'s lies inside, if there is one. */
const refAround = (config: Config, key: string): string | undefined =>
  ancestorKeys(key).find((ancestor) => Object.hasOwn(config.refs, ancestor));

/** Throws `conflictError` when `key` and a configured ref would share a directory tree. Pure, so
 * it can run again under the home lock at every write that commits to `key`. */
const ensureNoRefOverlap = (config: Config, key: RefKey): void => {
  const other = refAround(config, key) ?? refsInside(config, key)[0];
  if (other !== undefined) {
    throw conflictError(
      `ref '${key}' overlaps the configured ref '${other}': one checkout would lie inside the ` +
        'other, and refs cannot keep both — remove that ref first to add this one instead',
    );
  }
};

/** The checkout at `key`, unless it is not there. */
const hasCheckout = (home: RefsHome, key: string): boolean =>
  isGitCheckout(join(home.sourcesDir, ...key.split('/')));

/** The same question asked of the disk: a checkout no config entry names, such as a dry-run waiting
 * for its proposal, is in the way just as much. One inside `key`'s path is looked up through its
 * state entry, which a dry-run leaves behind. */
const ensureNoCheckoutOverlap = async (home: RefsHome, key: RefKey): Promise<void> => {
  const state = await readState(home);
  const inside = Object.keys(state.refs).filter((other) => isInside(other, key));
  const other = [...ancestorKeys(key), ...inside].find((candidate) => hasCheckout(home, candidate));
  if (other !== undefined) {
    throw conflictError(
      `ref '${key}' overlaps the checkout of '${other}', which is not a configured ref: one would ` +
        'lie inside the other — run refs doctor to see what it is',
    );
  }
};

export { ensureNoCheckoutOverlap, ensureNoRefOverlap, refAround, refsInside };
