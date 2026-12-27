import { addDryRunCommand, isPasteable, shellQuote } from '../shell-quote.ts';
import {
  buildFinalPackages,
  finalProposalPackages,
  requireDescribablePackages,
} from './add-packages.ts';
import {
  checkoutPath,
  isGitCheckout,
  notFoundError,
  resolveHome,
  usageError,
} from '@kaisers-io/refs-core';
import { cliOptsOf, emit, warningsFor, wrapAction } from '../output.ts';
import { runDryRunCore, writePendingProposal } from './add-dry-run.ts';
import type { CliContext } from '../context.ts';
import type { DryRunOutcome } from './add-dry-run.ts';
import type { FinalProposal } from '@kaisers-io/refs-core';
import type { FinalizeOpts } from './add-finalize.ts';
import type { FinalizedRefInput } from './add-packages.ts';
import type { RefsCommand } from './registry.ts';
import { finalizeRef } from './add-finalize.ts';
import { loadFinalProposal } from './add-proposal-io.ts';

// `refs add` — the two-phase flow (`--dry-run` proposes, `--proposal` finalizes) plus the
// `--description` one-shot convenience. This file owns mode selection, argument validation, and
// command registration; source resolution/pre-clone guards live in `add-source.ts`, the dry-run
// pipeline in `add-dry-run.ts`, package/proposal shaping in `add-packages.ts`, proposal-file/
// stdin loading in `add-proposal-io.ts`, and the finalize write path in `add-finalize.ts`.

type AddOutcome = {
  data: unknown;
  human: string[];
  warnings: string[];
};

const dryRunHuman = (key: string, dest: string): string[] => [
  `refs add: dry-run proposal ready for '${key}' (checkout: ${dest})`,
  'next: review the proposal, then pass it to refs add --proposal (a file, or - for stdin) to finalize',
];

/** Everything worth saying about one dry-run: what git is configured to run (read before the
 * clone), the clone's own warning (a partial-clone fallback) and detection's (a workspace
 * declaration it could not fully read). Independent facts, so all are reported rather than one
 * displacing another. */
const dryRunWarnings = (outcome: DryRunOutcome): string[] => [
  ...warningsFor(outcome.execSurfacesWarning),
  ...warningsFor(outcome.warning),
  ...warningsFor(outcome.detectionWarning),
];

const runAddDryRun = async (ctx: CliContext, source: string): Promise<AddOutcome> => {
  const outcome = await runDryRunCore(ctx, source);
  const home = resolveHome(ctx.env);
  await writePendingProposal(home, outcome.proposal.key, outcome.effectiveCloneMode);
  const warnings = dryRunWarnings(outcome);
  return {
    data: outcome.proposal,
    human: dryRunHuman(outcome.proposal.key, outcome.dest),
    warnings,
  };
};

const finalizeHuman = (key: string): string[] => [`refs add: '${key}' added to config`];

const buildProposalRef = (finalProposal: FinalProposal): FinalizedRefInput => {
  const ref: FinalizedRefInput = {
    default_branch: finalProposal.default_branch,
    description: finalProposal.description,
    key: finalProposal.key,
    url: finalProposal.url,
  };
  if (finalProposal.tag_format_candidate !== null) {
    ref.tag_format = finalProposal.tag_format_candidate;
  }
  const packages = finalProposalPackages(finalProposal.packages);
  if (packages !== undefined) {
    ref.packages = packages;
  }
  return ref;
};

/** The dry-run's checkout is gone; repeating the dry-run recreates it, and the proposal already
 * filled in can then be finalized as it is. */
const missingCheckoutMessage = (dest: string, url: string, location: string): string => {
  const dryRun = addDryRunCommand(url);
  const finalize = isPasteable(location) ? `--proposal=${shellQuote(location)}` : undefined;
  if (dryRun === undefined || finalize === undefined) {
    return `no checkout found at ${dest} — repeat the dry-run for this proposal's url, then add the proposal again`;
  }
  return `no checkout found at ${dest} — run: ${dryRun}, then refs add ${finalize}`;
};

const runAddProposal = async (ctx: CliContext, location: string): Promise<AddOutcome> => {
  // First, so that an unusable home is reported before `--proposal -` waits for a proposal.
  const home = resolveHome(ctx.env);
  const finalProposal = await loadFinalProposal(ctx, location);
  const dest = checkoutPath(home, finalProposal.key);
  if (!isGitCheckout(dest)) {
    throw notFoundError(missingCheckoutMessage(dest, finalProposal.url, location));
  }
  const ref = buildProposalRef(finalProposal);
  const { entry, key } = await finalizeRef(ctx, { dest, home, ref });
  return { data: { entry, key }, human: finalizeHuman(key), warnings: [] };
};

// `requireDescribablePackages` runs FIRST, before anything else here and before `finalizeRef` is
// ever reached — the one-shot `--description` text is the top-level ref's own description and not
// a fallback for any CHILD package, and detection supplies none (a manifest's own description does
// not survive the scan), so any child package must fail closed here, with no ref having been
// configured. The root package registered at `.` is the single exception, and not really
// an exception at all: it is this repository, so the ref's description describes it exactly (see
// `withRootDescription`).
const buildDescriptionRef = (
  outcome: DryRunOutcome,
  description: string,
  source: string,
): FinalizedRefInput => {
  requireDescribablePackages(outcome.proposal.packages, source, outcome.rootPackageName);
  const ref: FinalizedRefInput = {
    default_branch: outcome.proposal.default_branch,
    description,
    key: outcome.proposal.key,
    url: outcome.proposal.url,
  };
  if (outcome.proposal.tag_format_candidate !== null) {
    ref.tag_format = outcome.proposal.tag_format_candidate;
  }
  const packages = buildFinalPackages(outcome.proposal.packages, {
    refDescription: description,
    ...(outcome.rootPackageName === undefined ? {} : { rootPackageName: outcome.rootPackageName }),
  });
  if (packages !== undefined) {
    ref.packages = packages;
  }
  return ref;
};

// `writePendingProposal` runs BEFORE the guard, exactly as `--dry-run` does, because by this point
// this flow has done a dry-run's work: the checkout exists. Two things then follow from it that a
// refusal cannot provide afterwards.
//
// The clone's effective mode lives only in the clone's own output — a checkout that fell back to a
// full clone is indistinguishable on disk from a real partial one, since git records
// `remote.origin.promisor` and `partialclonefilter` for both. The recovery this refusal PRINTS
// reuses that checkout and never re-clones, so the mode is either persisted here or lost, and the
// finalize would record a full clone as `blobless`.
//
// And `doctor` reads the same state: without it the checkout is an orphan it offers to `rm -rf`,
// while the printed recovery tells the reader to reuse it. Recording the pending add makes those
// two agree.
const runAddDescription = async (
  ctx: CliContext,
  source: string,
  description: string,
): Promise<AddOutcome> => {
  const outcome = await runDryRunCore(ctx, source);
  const home = resolveHome(ctx.env);
  await writePendingProposal(home, outcome.proposal.key, outcome.effectiveCloneMode);
  const ref = buildDescriptionRef(outcome, description, source);
  const finalizeOpts: FinalizeOpts = { dest: outcome.dest, home, ref };
  if (outcome.effectiveCloneMode !== undefined) {
    finalizeOpts.effectiveCloneMode = outcome.effectiveCloneMode;
  }
  const { entry, key } = await finalizeRef(ctx, finalizeOpts);
  return { data: { entry, key }, human: finalizeHuman(key), warnings: dryRunWarnings(outcome) };
};

type AddOptions = {
  description?: string;
  dryRun: boolean;
  proposal?: string;
  source?: string;
};

const NEEDS_MODE_MESSAGE = 'refs add needs --dry-run, --proposal, or --description';
const MUTUALLY_EXCLUSIVE_MESSAGE =
  'refs add: use only one of --dry-run, --proposal, or --description';
const REQUIRES_SOURCE_MESSAGE = 'refs add requires <source> (a git url or npm:<package>)';

const assertSingleMode = (opts: AddOptions): void => {
  const activeCount = [
    opts.dryRun,
    opts.proposal !== undefined,
    opts.description !== undefined,
  ].filter(Boolean).length;
  if (activeCount > 1) {
    throw usageError(MUTUALLY_EXCLUSIVE_MESSAGE);
  }
  if (activeCount === 0) {
    throw usageError(NEEDS_MODE_MESSAGE);
  }
};

const requireSource = (source: string | undefined): string => {
  if (source === undefined || source === '') {
    throw usageError(REQUIRES_SOURCE_MESSAGE);
  }
  return source;
};

const runAdd = (ctx: CliContext, opts: AddOptions): Promise<AddOutcome> => {
  assertSingleMode(opts);
  if (opts.proposal !== undefined) {
    return runAddProposal(ctx, opts.proposal);
  }
  if (opts.description !== undefined) {
    return runAddDescription(ctx, requireSource(opts.source), opts.description);
  }
  return runAddDryRun(ctx, requireSource(opts.source));
};

// Builds `AddOptions` field-by-field (rather than a single object literal) because
// `exactOptionalPropertyTypes` forbids assigning a `string | undefined` value directly onto an
// optional `string` property — each field is only ever set when its source value is defined.
const buildAddOptions = (
  source: string | undefined,
  localOpts: { description?: string; dryRun?: boolean; proposal?: string },
): AddOptions => {
  const opts: AddOptions = { dryRun: localOpts.dryRun === true };
  if (source !== undefined) {
    opts.source = source;
  }
  if (localOpts.proposal !== undefined) {
    opts.proposal = localOpts.proposal;
  }
  if (localOpts.description !== undefined) {
    opts.description = localOpts.description;
  }
  return opts;
};

const registerAdd = (program: RefsCommand, ctx: CliContext): void => {
  program
    .command('add')
    .description(
      'Add a git reference in two phases: propose (--dry-run), then finalize (--proposal).',
    )
    .argument('[source]', 'git url or npm:<package> (omit when finalizing with --proposal)')
    .option('--dry-run', 'resolve and clone the source, writing a reviewable proposal')
    .option('--proposal <file>', 'finalize from a completed proposal JSON file (- for stdin)')
    .option(
      '--description <text>',
      'one-shot: dry-run then finalize immediately with this description',
    )
    .action((source, localOpts, command) => {
      const opts = cliOptsOf(command);
      return wrapAction(ctx, opts, async () => {
        const outcome = await runAdd(ctx, buildAddOptions(source, localOpts));
        emit(ctx, opts, outcome.human, outcome.data, outcome.warnings);
      })();
    });
};

export { registerAdd };
