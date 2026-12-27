import type { Config, RefsHome, State } from '@kaisers-io/refs-core';
import { isEnoent, isGitCheckout, readState, zState } from '@kaisers-io/refs-core';
import { rmCommand, shellQuote } from '../shell-quote.ts';
import type { CheckResult } from './doctor-types.ts';
import { join } from 'node:path';
import { keptPathsIn } from './remove-around.ts';
import { readdir } from 'node:fs/promises';
import { refAround } from './ref-overlap.ts';

// The orphans check: a checkout directory under sources/ that is not (or no longer) a configured
// ref. Deliberately read-only — it never deletes anything: a fresh pending_proposal_at (a
// dry-run clone still awaiting refs add --proposal/--description) reports as 'pending add';
// anything else reports as a true orphan with the exact rm -rf command a human/agent can run by
// hand.
//
// It also names configured refs whose checkouts lie inside one another. `refs add` refuses to
// create such a pair (`ref-overlap.ts`), so this is about homes that already hold one.

/** Never throws: `readState` is already self-healing for a corrupt/malformed state file, but an
 * unexpected fs fault (e.g. permission denied) still propagates from it — caught here too, since
 * `doctor` must run every check regardless of what it finds. */
const loadStateSafely = async (home: RefsHome): Promise<State> => {
  try {
    return await readState(home);
  } catch {
    return zState.parse({});
  }
};

const listSubdirNames = async (dir: string): Promise<string[]> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (isEnoent(error)) {
      return [];
    }
    throw error;
  }
};

/** Recursively walks `dir`, returning the segment path (relative to `sources/`) of every git
 * checkout found. A directory containing `.git` ends that branch of the walk rather than being
 * descended into further — a checkout's own internal folders are never mistaken for nested
 * checkouts. Recursive — the natural shape for the tree walk. */
const findCheckoutSegments = async (
  dir: string,
  segments: readonly string[],
): Promise<string[][]> => {
  if (isGitCheckout(dir)) {
    return [[...segments]];
  }
  const names = await listSubdirNames(dir);
  const nested = await Promise.all(
    names.map((name) => findCheckoutSegments(join(dir, name), [...segments, name])),
  );
  return nested.flat();
};

const TWENTY_FOUR_HOURS_MS = 86_400_000;

const isFreshPendingProposal = (state: State, key: string, now: number): boolean => {
  const pendingAt = state.refs[key]?.pending_proposal_at;
  if (pendingAt === undefined) {
    return false;
  }
  return now - Date.parse(pendingAt) < TWENTY_FOUR_HOURS_MS;
};

type OrphanCandidate = {
  dest: string;
  key: string;
};

/** The first configured ref whose checkout deleting `candidate` would delete too. Asked of the disk
 * rather than of the keys: where case is ignored, `P/build` holds the checkout of `p/build/soong`. */
const configuredInside = async (
  candidate: OrphanCandidate,
  configured: readonly OrphanCandidate[],
): Promise<string | undefined> => {
  const kept = await Promise.all(configured.map(({ dest }) => keptPathsIn(candidate.dest, [dest])));
  return configured.find((_ref, index) => kept[index]?.length !== 0)?.key;
};

type OrphanFacts = { configured: readonly OrphanCandidate[]; now: number; state: State };

const classifyOrphan = async (
  candidate: OrphanCandidate,
  { configured, now, state }: OrphanFacts,
): Promise<string> => {
  if (isFreshPendingProposal(state, candidate.key, now)) {
    return `${candidate.key}: pending add`;
  }
  const inner = await configuredInside(candidate, configured);
  if (inner !== undefined) {
    return `${candidate.key}: orphan, but it holds the checkout of ${inner} — ${inner} has to be removed first`;
  }
  // A directory name on disk may carry a control character, and a removal command that reaches a
  // terminal with one neutralised would name a DIFFERENT sibling — the one suggestion where being
  // slightly wrong cannot be undone. No command is offered for such a path.
  const removal = rmCommand(candidate.dest);
  return removal === undefined
    ? `${candidate.key}: orphan — its path cannot be put into a pasteable command; remove it by hand`
    : `${candidate.key}: orphan — remove with: ${removal}`;
};

const toCandidate = (home: RefsHome, segments: readonly string[]): OrphanCandidate => ({
  dest: join(home.sourcesDir, ...segments),
  key: segments.join('/'),
});

/** Checkouts `findCheckoutSegments` cannot see because they lie inside another one. Searching every
 * checkout for a further `.git` would walk whole repositories and report their submodules, so this
 * asks state instead: a dry-run and a sync both leave an entry there. */
const nestedOrphans = (home: RefsHome, state: State, found: readonly string[]): OrphanCandidate[] =>
  Object.keys(state.refs)
    .filter((key) => !found.includes(key))
    .map((key) => toCandidate(home, key.split('/')))
    .filter((candidate) => isGitCheckout(candidate.dest));

const overlapMessages = (config: Config): string[] =>
  Object.keys(config.refs)
    .toSorted()
    .flatMap((inner) => {
      const outer = refAround(config, inner);
      return outer === undefined
        ? []
        : [
            `${inner}: checked out inside ${outer}, and refs cannot keep both — run: ` +
              `refs remove ${shellQuote(outer)} (keeps ${inner}), or refs remove ${shellQuote(inner)}`,
          ];
    });

/** Every checkout under `sources/` that no configured ref names. */
const findOrphans = async (
  home: RefsHome,
  config: Config,
  state: State,
): Promise<OrphanCandidate[]> => {
  const segmentsList = await findCheckoutSegments(home.sourcesDir, []);
  const visible = segmentsList.map((segments) => toCandidate(home, segments));
  const nested = nestedOrphans(
    home,
    state,
    visible.map(({ key }) => key),
  );
  return [...visible, ...nested].filter(({ key }) => !Object.hasOwn(config.refs, key));
};

const checkOrphans = async (home: RefsHome, config: Config, state: State): Promise<CheckResult> => {
  const orphans = await findOrphans(home, config, state);
  const configured = Object.keys(config.refs).map((key) => toCandidate(home, key.split('/')));
  const facts = { configured, now: Date.now(), state };
  const found = await Promise.all(orphans.map((orphan) => classifyOrphan(orphan, facts)));
  const messages = [...found, ...overlapMessages(config)];
  return messages.length === 0
    ? { detail: 'no orphaned checkouts under sources/', name: 'orphans', status: 'ok' }
    : { detail: messages.join('; '), name: 'orphans', status: 'warn' };
};

export { checkOrphans, loadStateSafely };
