import type { CloneMode, RefKey, RefsHome, Runner } from '@kaisers-io/refs-core';
import { addDryRunCommand, rmCommand, shellQuote } from '../shell-quote.ts';
import {
  assertInsideSources,
  canonicalizeGitUrl,
  cloneRepo,
  conflictError,
  isGitCheckout,
  redactUrl,
  validationError,
  zRefState,
} from '@kaisers-io/refs-core';
import { dirname, join } from 'node:path';
import type { CliContext } from '../context.ts';
import { mkdir } from 'node:fs/promises';
import { progress } from '../output.ts';

// Checkout-identity + head-sha guards shared by `refs add`'s idempotent clone/finalize flow and
// `refs sync`'s per-ref pipeline (`sync-checkout.ts`). Owns everything that runs AGAINST an
// already-existing (or just-cloned) checkout directory: origin identity verification, the
// reuse-path managed-checkout marker check, and the finalize-time `HEAD` sha
// resolution/validation. Source resolution and the pre-clone case-collision guard live in
// `add-source.ts`.

const SUCCESS_EXIT_CODE = 0;

// BOTH url slots are redacted: `actual` is the url stored in a real checkout, which may itself carry
// embedded credentials (`https://token@host/...`) — and `expectedUrl` can carry them too: a `refs
// add --proposal` payload's `url` is only checked to be a non-empty string by `zFinalProposal`, so a
// credentialed url reaches this message verbatim; this error also lands in logs, not just the
// invoking terminal.
const originMismatchMessage = (dest: string, actual: string, expectedUrl: string): string =>
  `checkout at ${dest} points at '${redactUrl(actual)}' — expected '${redactUrl(expectedUrl)}'; ` +
  'remove the checkout directory or run refs remove before retrying';

const NO_ORIGIN_MARKER = '(no origin remote)';
const SEVERAL_ORIGINS_MARKER = '(several origin urls)';
const REWRITTEN_ORIGIN_MARKER = '(origin rewritten by the checkout itself)';

const NO_MATCH_EXIT_CODE = 1;

// git compares the section and the variable name without case and prints them in lower case.
const REWRITE_ARGS = ['--includes', '-z', '--get-regexp', String.raw`^url\..*\.insteadof$`];
/** What git is asked about a checkout's origin.
 *
 * `git remote get-url origin` is not asked: it applies the user's `url.<base>.insteadOf` rules, so
 * behind a mirror it answers with a url that was never configured. Such a rule in the user's config
 * says where to fetch from and is theirs to set. In the checkout's own config it is not something
 * refs or `git clone` writes, and it would send the next fetch to another repository.
 *
 * The urls are read from every scope, because git fetches from the first one, wherever it is set. The
 * rules are read from the two files a checkout has: `--local` leaves out `config.worktree`, which git
 * reads as well once `extensions.worktreeConfig` is set. (`--show-scope` would tell them apart in one
 * call, but only from git 2.26.) */
const ORIGIN_QUERIES = {
  localRewrites: ['config', '--local', ...REWRITE_ARGS],
  urls: ['config', '--includes', '-z', '--get-all', 'remote.origin.url'],
  worktreeRewrites: ['config', '--file', join('.git', 'config.worktree'), ...REWRITE_ARGS],
} as const;

/** The origin url stored in the checkout, or a marker that never canonicalizes when there is not
 * exactly one, or when the checkout's own config rewrites urls. Throws when git cannot read it. */
const storedOrigin = async (runner: Runner, dest: string): Promise<string> => {
  const [urls, ...rewrites] = await Promise.all(
    [ORIGIN_QUERIES.urls, ORIGIN_QUERIES.localRewrites, ORIGIN_QUERIES.worktreeRewrites].map(
      (args) => runner.run('git', args, { cwd: dest }),
    ),
  );
  if (rewrites.some((result) => result.exitCode === SUCCESS_EXIT_CODE)) {
    return REWRITTEN_ORIGIN_MARKER;
  }
  // stderr too: refs' runner also exits 1 when it refuses to start git, and says why there.
  // It is no mismatch either, whose message advises removing the checkout.
  const unread = rewrites.find(
    (result) => result.exitCode !== NO_MATCH_EXIT_CODE || result.stderr !== '',
  );
  if (unread !== undefined) {
    throw conflictError(
      `cannot read the git config of the checkout at ${dest}: ${unread.stderr.trim()}`,
    );
  }
  const [only, ...others] = (urls?.stdout ?? '').split('\0').filter((url) => url !== '');
  if (only === undefined) {
    return NO_ORIGIN_MARKER;
  }
  return others.length === 0 ? only : SEVERAL_ORIGINS_MARKER;
};

/** Canonicalizes `url` into its identity `key`, or `undefined` when it doesn't even parse as a
 * supported git url (an exotic/unsupported remote form) — callers treat that as a mismatch (fail
 * closed) rather than letting an uncomparable origin slide through unchecked. */
const originIdentityKey = (url: string, allowFileUrls: boolean): RefKey | undefined => {
  try {
    return canonicalizeGitUrl(url, { allowFileUrls }).key;
  } catch {
    return undefined;
  }
};

/** Verifies `opts.dest`'s `origin` remote resolves to the SAME repo IDENTITY as `opts.expectedUrl`
 * — compared via `canonicalizeGitUrl`'s canonical `key`, not byte-exact url equality. This
 * deliberately tolerates cosmetic variance (a trailing `.git`, host casing) and even transport
 * differences (`ssh://` vs `https://` of the same repo), treating them as the same identity. A
 * checkout without exactly one usable origin (`storedOrigin`) — or EITHER side (actual origin or
 * `opts.expectedUrl` itself) failing to canonicalize (some exotic/unsupported remote form) — is
 * treated as a mismatch too (fail closed, via `originIdentityKey`'s shared `undefined`-on-failure
 * handling for both sides), rendered as a marker in the error rather than surfacing raw git stderr,
 * or letting an uncomparable `opts.expectedUrl` slip through as a generic parse error
 * instead of this guard's actionable conflict message. */
const ensureCheckoutOrigin = async (
  runner: Runner,
  opts: { allowFileUrls: boolean; dest: string; expectedUrl: string },
): Promise<void> => {
  const actual = await storedOrigin(runner, opts.dest);
  const expectedKey = originIdentityKey(opts.expectedUrl, opts.allowFileUrls);
  const actualKey = originIdentityKey(actual, opts.allowFileUrls);
  if (expectedKey !== undefined && actualKey === expectedKey) {
    return;
  }
  throw conflictError(originMismatchMessage(opts.dest, actual, opts.expectedUrl));
};

const unmanagedCheckoutMessage = (dest: string): string => {
  const removal = rmCommand(dest);
  const how = removal === undefined ? 'by hand' : `(${removal})`;
  return `checkout at ${dest} exists but is not refs-managed — remove it ${how} and retry`;
};

/** Reuse-path-only guard: confirms `dest` is a checkout `refs` itself produced — the `cloneRepo`
 * marker (`core.hooksPath` pointing at this home's `hooksDir`) — rather than merely a directory
 * that happens to occupy the derived path and share the expected origin (e.g. a manual `git
 * clone` of the same repo, made before `refs add` ever ran against it). Adopting such a checkout
 * silently would be unsafe: a later `refs sync` hard-resets/cleans it (see `syncRef` in core),
 * which would destroy any history or work-in-progress the manual clone carried. Never applied
 * after a fresh clone — `cloneRepo` always stamps the marker itself, so a checkout we just created
 * is trusted unconditionally. */
const ensureManagedCheckout = async (
  runner: Runner,
  opts: { dest: string; hooksDir: string },
): Promise<void> => {
  const result = await runner.run('git', ['config', '--local', 'core.hooksPath'], {
    cwd: opts.dest,
  });
  // An unset marker is answered without a message. With one, git did not read the config, or refs'
  // runner refused to start git: that says nothing about whose checkout it is, so it must not end in
  // advice to delete it.
  if (result.exitCode !== SUCCESS_EXIT_CODE && result.stderr !== '') {
    throw conflictError(
      `cannot tell whether the checkout at ${opts.dest} is refs-managed: ${result.stderr.trim()}`,
    );
  }
  if (result.exitCode !== SUCCESS_EXIT_CODE || result.stdout.trim() !== opts.hooksDir) {
    throw conflictError(unmanagedCheckoutMessage(opts.dest));
  }
};

type CloneCheckoutOpts = {
  allowFileUrls: boolean;
  cloneUrl: string;
  dest: string;
  home: RefsHome;
  hooksDir: string;
  mode: CloneMode;
};

// The fresh-clone branch of `ensureClonedCheckout` (`dest` doesn't exist as a checkout yet):
// creates `dest`'s parent directories, emits the `cloning …` progress line (see
// `output.ts#progress`), then clones.
const cloneFresh = async (
  ctx: CliContext,
  opts: CloneCheckoutOpts,
): Promise<{ effectiveMode?: CloneMode; warning?: string }> => {
  await mkdir(dirname(opts.dest), { recursive: true });
  progress(ctx, `cloning ${redactUrl(opts.cloneUrl)} into ${opts.dest}…`);
  const result = await cloneRepo(ctx.runner, opts);
  if (result.warning === undefined) {
    return { effectiveMode: result.effectiveMode };
  }
  return { effectiveMode: result.effectiveMode, warning: result.warning };
};

/** Idempotent clone: reuses an already-healthy checkout (a `.git` dir already exists at `dest`)
 * rather than re-cloning, otherwise clones fresh — creating `dest`'s parent directories first.
 * `effectiveMode` is only known (and returned) when a clone actually ran: `cloneRepo` may downgrade
 * a requested `'blobless'` clone to `'full'` when the remote doesn't honour the partial-clone
 * filter (see `git/repo.ts#cloneRepo`), so callers must not assume the requested mode was used.
 * When *reusing* rather than cloning fresh, `opts.dest`'s origin identity must match
 * `opts.cloneUrl`'s (see `ensureCheckoutOrigin`) AND `opts.dest` must carry the refs-managed marker
 * (see `ensureManagedCheckout`) — a freshly-cloned checkout is trusted unconditionally for both,
 * since we just created it (and stamped the marker) ourselves. `opts.dest` is
 * containment-checked (`assertInsideSources`) up front, before EITHER branch — an existing
 * ancestor path segment under `opts.home.sourcesDir` could be a symlink pointing outside it (e.g.
 * a nested ref's checkout turned into a symlink), which would otherwise make the fresh clone
 * write outside the managed tree, or make the reuse branch ADOPT a checkout that physically lives
 * outside it (`isGitCheckout`'s existsSync follows symlinked ancestors) — every later sync would
 * then operate out there. */
const ensureClonedCheckout = async (
  ctx: CliContext,
  opts: CloneCheckoutOpts,
): Promise<{ effectiveMode?: CloneMode; warning?: string }> => {
  assertInsideSources(opts.home, opts.dest);
  if (isGitCheckout(opts.dest)) {
    await ensureCheckoutOrigin(ctx.runner, {
      allowFileUrls: opts.allowFileUrls,
      dest: opts.dest,
      expectedUrl: opts.cloneUrl,
    });
    await ensureManagedCheckout(ctx.runner, { dest: opts.dest, hooksDir: opts.hooksDir });
    return {};
  }
  return cloneFresh(ctx, opts);
};

type HeadOpts = {
  allowFileUrls: boolean;
  /** Whether config already holds the ref (`sync`), so `refs remove` can clear it. A ref still
   * being added is not configured, and `refs remove` answers `not_found` for it while leaving the
   * checkout in place; only removing the directory clears the way for a new dry-run. */
  configured: boolean;
  dest: string;
  expectedUrl: string;
  hooksDir: string;
  key: RefKey;
};

const revParseFailedMessage = (opts: HeadOpts): string => {
  const clear = opts.configured ? `refs remove ${shellQuote(opts.key)}` : rmCommand(opts.dest);
  const dryRun = addDryRunCommand(opts.expectedUrl);
  const recovery =
    clear === undefined || dryRun === undefined
      ? 'remove it, then repeat the dry-run for its url'
      : `run: ${clear}, then ${dryRun}`;
  return `checkout for '${opts.key}' at ${opts.dest} is missing or corrupt (git rev-parse HEAD failed) — ${recovery}`;
};

const HEAD_SHA_HEX_LENGTH = 40;

const unsupportedHeadShaMessage = (key: RefKey, dest: string, sha: string): string =>
  `checkout for '${key}' at ${dest} has a HEAD sha refs cannot store yet (${sha.length} hex ` +
  `chars, expected ${HEAD_SHA_HEX_LENGTH}) — only SHA-1 repositories are supported for now; ` +
  '`--object-format=sha256` repositories are not yet supported';

/** Resolves the finalize-time `HEAD` sha for `opts.dest`, verifying (in order) that its origin
 * identity still matches `opts.expectedUrl` (see `ensureCheckoutOrigin`), that `opts.dest` still
 * carries the refs-managed marker (see `ensureManagedCheckout`) — otherwise a checkout dry-run
 * created could be swapped out for an unmanaged manual clone of the SAME origin before finalize
 * ever runs, which would adopt it (config written) despite `refs sync` later hard-resetting/
 * cleaning it (see `ensureManagedCheckout`'s own comment) — that `git rev-parse HEAD` actually
 * succeeds — `Runner.run` never throws on a non-zero exit, so a corrupt/removed checkout would
 * otherwise hand back garbage `stdout` instead of failing — AND that the resulting sha has the
 * exact shape `zState`'s `head_sha` field requires (imported from core, not retyped locally): a
 * SHA-256 (`--object-format=sha256`) repo yields a 64-character HEAD, rejected here so finalize
 * fails before any document is built or written (see `finalizeRef` in `add-finalize.ts`). Called
 * under the per-ref lock, strictly before any config/state write, so any of these failures is
 * caught before anything is persisted. */
const resolveCheckoutHead = async (runner: Runner, opts: HeadOpts): Promise<string> => {
  await ensureCheckoutOrigin(runner, opts);
  await ensureManagedCheckout(runner, { dest: opts.dest, hooksDir: opts.hooksDir });
  const headResult = await runner.run('git', ['rev-parse', 'HEAD'], { cwd: opts.dest });
  if (headResult.exitCode !== SUCCESS_EXIT_CODE) {
    throw validationError(revParseFailedMessage(opts));
  }
  const sha = headResult.stdout.trim();
  const parsed = zRefState.shape.head_sha.safeParse(sha);
  if (!parsed.success) {
    throw validationError(unsupportedHeadShaMessage(opts.key, opts.dest, sha));
  }
  return sha;
};

export { ensureCheckoutOrigin, ensureClonedCheckout, ensureManagedCheckout, resolveCheckoutHead };
