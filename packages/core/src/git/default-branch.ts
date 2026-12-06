import type { Runner } from '../proc/runner.ts';
import { isBranchName } from '../schemas/branch-name.ts';
import { validationError } from '../errors.ts';

const SUCCESS_EXIT_CODE = 0;
const ORIGIN_PREFIX = 'refs/remotes/origin/';

// The full ref, not `--short`: that abbreviates to the shortest UNAMBIGUOUS name rather than
// stripping a prefix, so a tag literally named `origin/main` turns the answer into
// `remotes/origin/main` — a valid branch name that does not exist. A target outside
// `refs/remotes/origin/` counts as undetected.
//
// One attempt at resolving `origin/HEAD`; `undefined` if the ref doesn't exist (yet) — the caller
// decides whether to refresh and retry.
const tryReadOriginHead = async (runner: Runner, dir: string): Promise<string | undefined> => {
  const result = await runner.run('git', ['symbolic-ref', 'refs/remotes/origin/HEAD'], {
    cwd: dir,
  });
  const ref = result.stdout.trim();
  if (result.exitCode !== SUCCESS_EXIT_CODE || !ref.startsWith(ORIGIN_PREFIX)) {
    return undefined;
  }
  return ref.slice(ORIGIN_PREFIX.length);
};

// The name comes from the repository, and every caller records it as `default_branch`: one git
// refuses (`-x`) would make every later `refs sync` fail on a value nobody typed.
const requireBranchName = (branch: string): string => {
  if (!isBranchName(branch)) {
    throw validationError(
      `this repository's HEAD names a branch git will not accept: ${JSON.stringify(branch)}. ` +
        'refs cannot synchronise a ref with that default branch — the name comes from the ' +
        'repository, so there is nothing to correct in this command.',
    );
  }
  return branch;
};

// Resolves the remote's default branch via `refs/remotes/origin/HEAD`; if stale/absent, refreshes
// with `git remote set-head origin --auto` and retries once. Throws if still undetectable.
//
// The fallback `set-head` WRITES `refs/remotes/origin/HEAD`, and from git 2.54 that ref update runs
// `reference-transaction`, from an inherited command-scope `core.hooksPath=.githooks` too. What
// keeps that from running a hook the checkout tracks is the pin the CLI puts on every git call
// (`pinned-hooks.ts`). Measured on git 2.54.0 and 2.55.0; git 2.43 runs no hook here.
const readDefaultBranch = async (runner: Runner, dir: string): Promise<string> => {
  const direct = await tryReadOriginHead(runner, dir);
  if (direct !== undefined) {
    return requireBranchName(direct);
  }
  await runner.run('git', ['remote', 'set-head', 'origin', '--auto'], { cwd: dir });
  const retried = await tryReadOriginHead(runner, dir);
  if (retried !== undefined) {
    return requireBranchName(retried);
  }
  throw validationError(`could not detect the default branch for checkout: ${dir}`);
};

export { readDefaultBranch };
