import type { RefEntry, RefKey, RefsHome } from '@kaisers-io/refs-core';
import { allowFileUrlsFrom, refLockName } from './add-source.ts';
import {
  assertInsideSources,
  canonicalizeGitUrl,
  checkoutPath,
  isBranchName,
  isGitCheckout,
  readConfig,
  redactUrl,
  resolveHome,
  usageError,
  validationError,
  withLock,
  writeConfig,
  zRefEntry,
} from '@kaisers-io/refs-core';
import type { CliContext } from '../context.ts';
import type { EditData } from './edit.ts';
import { editPackageField } from './edit-package.ts';
import { ensureManagedCheckout } from './add-checkout-guards.ts';
import { matchRefKey } from './list.ts';
import { normalizeEditValue } from './edit-envelope.ts';
import { requireEntry } from './ref-context.ts';
import { z } from 'zod';

// `refs edit <ref> <field> <value> [--package <name>]` — mutates one top-level ref field, or (with
// `--package`) delegates to `edit-package.ts` for one field of a registered package instead.
// `url` gets its own path (`editUrlField`): the new value is canonicalized and MUST derive the
// same ref key the ref is already stored under (spec: editing url can't silently re-key a ref —
// that's what remove + re-add is for), and the checkout's `origin` remote is rewritten to match
// when a checkout exists. Each of edit's three modes lives in its own module (edit-settings.ts /
// edit-ref.ts / edit-package.ts); edit.ts only dispatches.

type EditRefArgs = {
  field: string;
  opts: { packageName?: string };
  query: string;
  value: string;
};

const PACKAGES_FIELD = 'packages';
const DECLINED_FIELD = 'declined_packages';
const URL_FIELD = 'url';
const BRANCH_FIELD = 'default_branch';
const SUCCESS_EXIT_CODE = 0;

const PACKAGES_USAGE_MESSAGE = 'use --package <name> <field> <value>';
const DIFFERENT_KEY_MESSAGE = 'new url derives a different key — remove and re-add instead';

const refFieldNames = (): string =>
  Object.keys(zRefEntry.shape)
    .filter((name) => name !== PACKAGES_FIELD && name !== DECLINED_FIELD)
    .toSorted()
    .join(', ');

const unknownFieldMessage = (field: string): string =>
  `unknown ref field '${field}' — valid fields: ${refFieldNames()}`;

const isRefField = (field: string): field is keyof typeof zRefEntry.shape =>
  Object.hasOwn(zRefEntry.shape, field);

// `cloneUrl` is redacted even though it passed canonicalization: a password-less ssh USERNAME
// legally survives it (only passwords are rejected), so a token-shaped username would otherwise
// land in this error and in logs.
const remoteRewriteFailedMessage = (dest: string, cloneUrl: string, stderr: string): string =>
  `failed to rewrite git remote at ${dest} to '${redactUrl(cloneUrl)}': ${stderr.trim()}`;

/** Rewrites `dest`'s `origin` remote to `cloneUrl` via `git remote set-url origin <url>` — but
 * only when `dest` is actually a checkout (an added-but-never-synced ref, or one whose checkout
 * was removed, has nothing to rewrite). `dest` is containment-checked (`assertInsideSources`)
 * FIRST, before even the `isGitCheckout` probe: `git remote set-url` writes `.git/config`, so a
 * symlinked ancestor under sources/ would otherwise get an OUTSIDE repo's origin rewritten — and
 * the caller would then persist the new url to config on top of it. A checkout-less dest still
 * passes the guard (its non-existing suffix resolves inside sources/), keeping the
 * added-but-never-synced edit path working. A repository refs did not create is refused, as `sync`
 * refuses it: its origin is not refs' to change. A failed rewrite (e.g. no `origin` remote configured)
 * surfaces as a `validationError` rather than silently leaving config and checkout out of sync. */
const rewriteRemoteIfCheckedOut = async (
  ctx: CliContext,
  opts: { cloneUrl: string; dest: string; home: RefsHome },
): Promise<void> => {
  assertInsideSources(opts.home, opts.dest);
  if (!isGitCheckout(opts.dest)) {
    return;
  }
  await ensureManagedCheckout(ctx.runner, { dest: opts.dest, hooksDir: opts.home.hooksDir });
  // `--` for the same reason as in `cloneRepo`: end option parsing so a flag-shaped url can only
  // be read as a url. The failure here is quieter than a clone's. `git remote set-url origin
  // --push <url>` reads `--push` as an option and writes the PUSH url, leaving the fetch url
  // stale and the command exiting 0 — the checkout would keep fetching from the old remote with
  // nothing to show for it. This url arrives canonicalized, so that cannot happen today; the
  // separator is what keeps it from depending on that.
  const result = await ctx.runner.run('git', ['remote', 'set-url', '--', 'origin', opts.cloneUrl], {
    cwd: opts.dest,
  });
  if (result.exitCode !== SUCCESS_EXIT_CODE) {
    throw validationError(remoteRewriteFailedMessage(opts.dest, opts.cloneUrl, result.stderr));
  }
};

const editUrlField = async (
  ctx: CliContext,
  args: { entry: RefEntry; home: RefsHome; key: RefKey; value: string },
): Promise<RefEntry> => {
  const canonical = canonicalizeGitUrl(args.value, { allowFileUrls: allowFileUrlsFrom(ctx.env) });
  if (canonical.key !== args.key) {
    throw validationError(DIFFERENT_KEY_MESSAGE);
  }
  const dest = checkoutPath(args.home, args.key);
  await rewriteRemoteIfCheckedOut(ctx, { cloneUrl: canonical.cloneUrl, dest, home: args.home });
  return { ...args.entry, url: canonical.cloneUrl };
};

const editPlainRefField = (
  entry: RefEntry,
  field: keyof typeof zRefEntry.shape,
  value: string,
): RefEntry => {
  // Checked here rather than in `zRefEntry`, which is the schema that READS an existing config: a
  // rule on the read path would make a config recorded before the rule existed unloadable, and
  // `edit` and `remove` both read it before they can repair anything. So the entry point refuses a
  // new bad value while an old one stays reachable.
  if (field === BRANCH_FIELD && !isBranchName(value)) {
    throw validationError(
      `'${value}' is not a name git accepts for a branch, so refs could not synchronise this ref`,
    );
  }
  const candidate = { ...entry, [field]: value };
  const parsed = zRefEntry.safeParse(candidate);
  if (!parsed.success) {
    throw validationError(z.prettifyError(parsed.error));
  }
  return parsed.data;
};

/** `url` needs its own (async, checkout-touching) path; every other recognized field is a plain
 * re-validated assignment (`editPlainRefField`). */
const resolveUpdatedEntry = (
  ctx: CliContext,
  args: {
    entry: RefEntry;
    field: keyof typeof zRefEntry.shape;
    home: RefsHome;
    key: RefKey;
    value: string;
  },
): Promise<RefEntry> => {
  if (args.field === URL_FIELD) {
    return editUrlField(ctx, {
      entry: args.entry,
      home: args.home,
      key: args.key,
      value: args.value,
    });
  }
  return Promise.resolve(editPlainRefField(args.entry, args.field, args.value));
};

const editTopLevelField = async (
  ctx: CliContext,
  args: { entry: RefEntry; field: string; home: RefsHome; key: RefKey; value: string },
): Promise<{ new: unknown; old: unknown; updated: RefEntry }> => {
  const { field } = args;
  if (field === PACKAGES_FIELD) {
    throw usageError(PACKAGES_USAGE_MESSAGE);
  }
  if (field === DECLINED_FIELD) {
    throw usageError('use --package <name> --decline or --undecline with --path <path>');
  }
  if (!isRefField(field)) {
    throw usageError(unknownFieldMessage(field));
  }
  const old: unknown = args.entry[field];
  const updated = await resolveUpdatedEntry(ctx, {
    entry: args.entry,
    field,
    home: args.home,
    key: args.key,
    value: args.value,
  });
  return { new: updated[field], old, updated };
};

const editUnderHomeLock = (
  ctx: CliContext,
  home: RefsHome,
  args: EditRefArgs,
): Promise<EditData> => {
  const { field, opts, query, value } = args;
  return withLock(home, 'home', async () => {
    const config = await readConfig(home);
    const key = matchRefKey(config, query);
    const entry = requireEntry(config, key);
    if (opts.packageName !== undefined) {
      return editPackageField({
        config,
        entry,
        field,
        home,
        key,
        packageName: opts.packageName,
        value,
      });
    }
    const result = await editTopLevelField(ctx, { entry, field, home, key, value });
    await writeConfig(home, { ...config, refs: { ...config.refs, [key]: result.updated } });
    return {
      field,
      key,
      new: normalizeEditValue(result.new),
      old: normalizeEditValue(result.old),
    };
  });
};

/** Editing `url` writes to the checkout, so it also holds the ref's own lock, taken first as
 * `remove` does: the other order could wait for a `remove` that waits for the home lock. The key is
 * looked up before either lock because it names the first one, and again under both. */
const runEditRef = async (ctx: CliContext, args: EditRefArgs): Promise<EditData> => {
  const home = resolveHome(ctx.env);
  if (args.field !== URL_FIELD || args.opts.packageName !== undefined) {
    return editUnderHomeLock(ctx, home, args);
  }
  const key = matchRefKey(await readConfig(home), args.query);
  return withLock(home, refLockName(key), () =>
    editUnderHomeLock(ctx, home, { ...args, query: key }),
  );
};

export { runEditRef };
