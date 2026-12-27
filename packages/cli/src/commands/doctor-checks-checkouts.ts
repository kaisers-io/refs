import type { Config, RefKey, RefsHome, Runner } from '@kaisers-io/refs-core';
import { access, constants, readdir } from 'node:fs/promises';
import { checkoutPath, isEnoent, isGitCheckout, zRefKey } from '@kaisers-io/refs-core';
import type { CheckResult } from './doctor-types.ts';
import type { CliContext } from '../context.ts';
import { join } from 'node:path';
import { mapGated } from './sync-semaphore.ts';
import { rmCommand } from '../shell-quote.ts';

// `hooks-guard` and `dirty-checkouts` — the two checks that iterate configured refs whose checkout
// currently exists, each running one `git` command per checkout via the injected `Runner`.
// Both checks derive their checkout list from the shared existingCheckouts filter below, so they
// never work from two independently-derived (and potentially diverging) lists.

const SUCCESS_EXIT_CODE = 0;
const KEY_NOT_SET_EXIT_CODE = 1;

// How many of those per-checkout `git` children may run at once. Unbounded, a home with hundreds
// of refs spawned hundreds of processes in one burst, which is what runs into per-process fd and
// process limits (and is slow to spawn on Windows). The probes are local and short, so the cap
// costs a setup with few refs nothing. A bound, not a tuned number.
const CHECKOUT_GIT_CONCURRENCY = 8;

type ExistingCheckout = {
  dest: string;
  key: RefKey;
};

/** Every configured ref whose checkout directory currently exists on disk — a ref with a missing
 * checkout is out of scope for both checks below (`refs list`/`refs sync` already surface that
 * state elsewhere; there is nothing to probe with `git` against a directory that isn't there). */
const existingCheckouts = (home: RefsHome, config: Config): ExistingCheckout[] =>
  Object.keys(config.refs)
    .map((raw) => zRefKey.parse(raw))
    .map((key) => ({ dest: checkoutPath(home, key), key }))
    .filter((item) => isGitCheckout(item.dest));

const PRE_COMMIT_HOOK_NAME = 'pre-commit';
const PRE_PUSH_HOOK_NAME = 'pre-push';
// Both hooks are installed together by core's installHooksGuard (the read-only guard covers
// commits AND pushes). The guard is only intact when BOTH are present and executable, so this
// check fails if either one is missing — never just pre-commit.
const GUARD_HOOK_NAMES = [PRE_COMMIT_HOOK_NAME, PRE_PUSH_HOOK_NAME] as const;

type GuardHookName = (typeof GUARD_HOOK_NAMES)[number];

const hookExecutable = async (home: RefsHome, name: string): Promise<boolean> => {
  try {
    await access(join(home.hooksDir, name), constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Every guard hook name that is missing or not executable — empty when both are present, naming
 * whichever one(s) failed rather than collapsing to a single generic "hooks missing" message. */
const missingGuardHooks = async (home: RefsHome): Promise<string[]> => {
  const flags = await Promise.all(GUARD_HOOK_NAMES.map((name) => hookExecutable(home, name)));
  return GUARD_HOOK_NAMES.filter((_name, index) => !flags[index]);
};

/** Everything in the hooks directory that refs did not put there.
 *
 * git resolves hook NAMES against `core.hooksPath`, not against the two names refs installed, so
 * asking only whether those two are present and executable states a guarantee about two filenames
 * and says nothing about the rest of the directory. Measured on git 2.54: a `post-checkout` placed
 * here RUNS during `refs sync`, while `doctor` reported the guard `ok` — the check that exists to
 * confirm the guard could not see the file that defeats it.
 *
 * Every entry is reported, not only the executable ones with hook names git knows. Which names a
 * given git invokes is a property of that git, and the point of enumerating is to stop deciding
 * from a list refs maintains. What is NOT claimed is that every reported entry runs: a
 * non-executable file does not, and the finding is that the directory holds something whose
 * provenance refs cannot account for.
 *
 * A leftover `<name>.tmp-<uuid>` from an interrupted `refs init` is reported for the same reason
 * and is not exempted by pattern. It is genuinely something that should not be there, removing it
 * is the right repair, and a pattern exemption would be a name an unexpected file could take.
 *
 * ENOENT means the directory is not there at all, which `missingGuardHooks` already reports with
 * the remedy that fixes it. Any other error is left to propagate: `doctor` turns it into a failing
 * check, and one that could not look must not answer `ok`. */
const unexpectedHookEntries = async (home: RefsHome): Promise<string[]> => {
  try {
    const entries = await readdir(home.hooksDir);
    return entries.filter((name) => !GUARD_HOOK_NAMES.includes(name as GuardHookName)).toSorted();
  } catch (error) {
    if (isEnoent(error)) {
      return [];
    }
    throw error;
  }
};

type MarkerFault = { readable: boolean; text: string };

/** What is wrong with `item`'s `core.hooksPath`, or `undefined` when it names THIS home's hooks
 * directory — the same marker `cloneRepo`/`ensureManagedCheckout` stamp/verify elsewhere, re-checked
 * here per-checkout as `doctor`'s own read-only-guard integrity sweep. */
const markerFault = async (
  ctx: CliContext,
  home: RefsHome,
  item: ExistingCheckout,
): Promise<MarkerFault | undefined> => {
  const result = await ctx.runner.run('git', ['config', '--local', '--get', 'core.hooksPath'], {
    cwd: item.dest,
  });
  if (result.exitCode === SUCCESS_EXIT_CODE) {
    const stored = result.stdout.trim();
    return stored === home.hooksDir
      ? undefined
      : { readable: true, text: `${item.key} (stores ${stored})` };
  }
  // Exit 1 without a message is git's answer that the key is not set. Anything else is no answer:
  // refs' runner also exits 1 when it refuses to start git, and says why.
  return result.exitCode === KEY_NOT_SET_EXIT_CODE && result.stderr === ''
    ? { readable: true, text: `${item.key} (stores none)` }
    : { readable: false, text: `${item.key} (${result.stderr.trim()})` };
};

/** `refs init` does not repair these and is not named: it writes hooks, never a checkout. Neither is
 * a command that deletes the checkouts, because the marker does not say why it differs: the home was
 * moved or is reached by another path, something else set it, or refs did not make the clone, and
 * then it may hold somebody's work or another ref's checkout. Setting the marker instead would hand
 * such a clone to `refs sync`, which hard-resets what it manages. */
const differingClause = (hooksDir: string, faults: readonly string[]): string =>
  `core.hooksPath is not ${hooksDir} for: ${faults.join(', ')} — was the refs home moved, or is ` +
  'REFS_HOME another path to it? Use the old path again, or have refs clone these again: check ' +
  'that a checkout holds nothing of yours, delete its directory, then run: refs sync';

const markerClauses = (hooksDir: string, faults: readonly MarkerFault[]): string[] => {
  const textsOf = (readable: boolean): string[] =>
    faults.filter((fault) => fault.readable === readable).map((fault) => fault.text);
  const [differing, unread] = [textsOf(true), textsOf(false)];
  return [
    ...(differing.length === 0 ? [] : [differingClause(hooksDir, differing)]),
    ...(unread.length === 0 ? [] : [`core.hooksPath could not be read for: ${unread.join(', ')}`]),
  ];
};

const unexpectedHooksClause = (hooksDir: string, unexpected: readonly string[]): string => {
  const names = unexpected.map((name) => `hooks/${name}`).join(', ');
  const removal = rmCommand(unexpected.map((name) => join(hooksDir, name)));
  const advice =
    removal === undefined ? 'remove the unexpected entries manually' : `remove: ${removal}`;
  return (
    `${names}: not installed by refs — this is the directory git resolves hook names against ` +
    `for every managed checkout, so nothing whose provenance refs cannot account for belongs ` +
    `in it; ${advice}`
  );
};

/** Every failing fact, not just the first. Reporting one at a time made a repair that fixed it
 * reveal the next only on the following run — and all three are already computed here. */
const hooksGuardFailures = (opts: {
  hooksDir: string;
  markerFaults: readonly MarkerFault[];
  missingHooks: readonly string[];
  unexpected: readonly string[];
}): string[] => {
  const clauses: string[] = [];
  if (opts.unexpected.length > 0) {
    clauses.push(unexpectedHooksClause(opts.hooksDir, opts.unexpected));
  }
  if (opts.missingHooks.length > 0) {
    clauses.push(
      `${opts.missingHooks.map((name) => `hooks/${name}`).join(', ')} missing or not executable — run: refs init`,
    );
  }
  return [...clauses, ...markerClauses(opts.hooksDir, opts.markerFaults)];
};

const buildHooksGuardResult = (opts: {
  checkoutCount: number;
  hooksDir: string;
  markerFaults: readonly MarkerFault[];
  missingHooks: readonly string[];
  unexpected: readonly string[];
}): CheckResult => {
  const failures = hooksGuardFailures(opts);
  if (failures.length > 0) {
    return { detail: failures.join('; '), name: 'hooks-guard', status: 'fail' };
  }
  const guardedNames = GUARD_HOOK_NAMES.map((name) => `hooks/${name}`).join(', ');
  return {
    detail: `${guardedNames} present; ${opts.checkoutCount} checkout(s) guarded`,
    name: 'hooks-guard',
    status: 'ok',
  };
};

const checkHooksGuard = async (
  ctx: CliContext,
  home: RefsHome,
  config: Config,
): Promise<CheckResult> => {
  const checkouts = existingCheckouts(home, config);
  const [missingHooks, unexpected, markerFaults] = await Promise.all([
    missingGuardHooks(home),
    unexpectedHookEntries(home),
    mapGated(checkouts, CHECKOUT_GIT_CONCURRENCY, (item) => markerFault(ctx, home, item)),
  ]);
  return buildHooksGuardResult({
    checkoutCount: checkouts.length,
    hooksDir: home.hooksDir,
    markerFaults: markerFaults.filter((fault) => fault !== undefined),
    missingHooks,
    unexpected,
  });
};

type CheckoutStatus = {
  broken: boolean;
  detail: string;
  dirty: boolean;
  key: string;
};

/** A non-zero exit from `git status --porcelain` (e.g. a stripped/corrupt `.git`, permissions
 * denied on the working tree) means the checkout couldn't be inspected at all — that is a
 * `broken` checkout, distinct from (and reported instead of) a merely `dirty` one: an empty
 * `stdout` from a FAILED command is not the same fact as an empty `stdout` from a SUCCESSFUL one,
 * and treating them alike would silently report a broken checkout as clean.
 *
 * `runner` carries refs' hooks pin (`pinned-runner.ts`). `status` refreshes the index when stat data
 * went stale — a tracked file's mtime changing is enough — and that write runs
 * `post-index-change`, from an inherited command-scope `core.hooksPath=.githooks` too: a hook the
 * checkout tracks itself, run by a diagnostic. Measured on git 2.43, 2.54 and 2.55. */
const checkoutStatusFor = async (
  runner: Runner,
  item: ExistingCheckout,
): Promise<CheckoutStatus> => {
  const result = await runner.run('git', ['status', '--porcelain'], { cwd: item.dest });
  if (result.exitCode !== SUCCESS_EXIT_CODE) {
    return { broken: true, detail: result.stderr.trim(), dirty: false, key: item.key };
  }
  return { broken: false, detail: '', dirty: result.stdout.trim() !== '', key: item.key };
};

const buildDirtyCheckoutsResult = (statuses: readonly CheckoutStatus[]): CheckResult => {
  const broken = statuses.filter((status) => status.broken);
  if (broken.length > 0) {
    const detail = broken
      .map((status) => `${status.key}: git status failed — ${status.detail}`)
      .join('; ');
    return { detail, name: 'dirty-checkouts', status: 'fail' };
  }
  const dirtyKeys = statuses.filter((status) => status.dirty).map((status) => status.key);
  if (dirtyKeys.length === 0) {
    return { detail: 'no local changes in any checkout', name: 'dirty-checkouts', status: 'ok' };
  }
  return {
    detail: `local changes will be discarded on next sync: ${dirtyKeys.join(', ')}`,
    name: 'dirty-checkouts',
    status: 'warn',
  };
};

const checkDirtyCheckouts = async (
  ctx: CliContext,
  home: RefsHome,
  config: Config,
): Promise<CheckResult> => {
  const checkouts = existingCheckouts(home, config);
  const statuses = await mapGated(checkouts, CHECKOUT_GIT_CONCURRENCY, (item) =>
    checkoutStatusFor(ctx.runner, item),
  );
  return buildDirtyCheckoutsResult(statuses);
};

export { CHECKOUT_GIT_CONCURRENCY, checkDirtyCheckouts, checkHooksGuard, existingCheckouts };
export type { ExistingCheckout };
