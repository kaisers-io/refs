// IO orchestration for workspace package detection: which patterns survive a declaration's
// negations, and shaping the result. Turning one pattern into directories lives in
// `workspaces-expand.ts`; which shapes exist at all, in `workspaces-shapes.ts`.
//
// HOW EXACT THIS HAS TO BE, because the question has no natural end otherwise. npm's workspace
// resolution is a large surface and this file emulates part of it; the stopping rule is the
// DIRECTION a divergence errs in, not how many shapes are covered.
//
//   - Missing a package the repository declares is a real defect. `refs resolve` then answers
//     `not_found` for source that is right there, which is the failure this whole tool exists to
//     prevent. The re-inclusion rule and the `!!` handling are here for that reason.
//   - Including one the repository excludes is tolerated. The entry points at a real directory
//     holding a real manifest, in a repository the user asked to track; the cost is an extra
//     routing target, not a wrong answer.
//
// Known divergences, all of the tolerated kind, measured against `@npmcli/map-workspaces`:
//
//   ["packages/*", "!packages/./core"]                             npm: (none)   here: core
//   ["packages/*", "!packages/core", "!packages/core", "packages/core"]
//                                                                  npm: (none)   here: core
//
// The first is `.` inside a pattern rather than at its start; the second is npm cancelling only
// ONE of a repeated exclusion. Fixing either would add emulation for no behavioural gain. A review
// finding in this direction is a note for this list, not a change.
import type {
  WorkspaceDiagnostic,
  WorkspacePackage,
  WorkspaceScan,
} from './workspaces-patterns.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import { deduplicateAndSort, sortDiagnostics } from './workspaces-patterns.ts';
import { isNegatedPattern, matchesPattern, negatedBody } from './workspaces-shapes.ts';
import { partitionProbes, probePackageDir } from './workspaces-probe.ts';
import { probeRootPackage, withoutClaimedRoot } from './workspaces-root.ts';
import type { DeclaredPattern } from './workspaces-parse.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import type { ExcludedDirs } from './workspaces-expand.ts';
import type { ExpandResult } from './workspaces-probe.ts';
import type { ScanBudget } from './workspaces-recursive.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import { expandGlobPattern } from './workspaces-expand.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import { newScanBudget } from './workspaces-recursive.ts';
import { readDeclarations } from './workspaces-declarations.ts';

/** Whether `pattern`, read as a path, is what `negation` names.
 *
 * npm's re-inclusion test, run the way npm runs it: `appendNegatedPatterns` in
 * `@npmcli/map-workspaces` calls `minimatch(pattern, negatedPattern)` — the positive pattern is
 * matched AS A PATH against the negation. The difference from matching selected directories is
 * visible: after `!packages/cli`, a later literal `packages/cli` cancels the exclusion, while a
 * later `packages/*` does not, though it selects that same directory.
 *
 * Calling the same matcher is what makes the trailing-slash asymmetry fall out rather than need
 * restating: `minimatch('packages/cli/', 'packages/cli')` is true, the reverse is false. */
const cancels = (pattern: string, negation: string): boolean =>
  matchesPattern(negatedBody(pattern), negatedBody(negation));

type Selection = { negations: string[]; patterns: DeclaredPattern[] };

/** pnpm's rule: a negation is an ignore, and nothing takes it back.
 *
 * `find-packages` hands the declaration to tinyglobby, where `!packages/cli` filters the results
 * and a later `packages/cli` does not reinstate it. Verified against pnpm itself: for
 * `['packages/*', '!packages/cli', 'packages/cli']` it reports only the other package, where npm
 * reports both. */
const selectPnpmPatterns = (declared: readonly DeclaredPattern[]): Selection => ({
  negations: declared.map((entry) => entry.pattern).filter((pattern) => isNegatedPattern(pattern)),
  patterns: declared.filter((entry) => !isNegatedPattern(entry.pattern)),
});

/** npm's `appendNegatedPatterns`, for the shapes this scanner supports.
 *
 * Walk the declaration in order. A negation is remembered. A positive pattern first CANCELS every
 * remembered negation it names, then joins the list — which is why order and repetition both
 * matter, and why the declaration reaches here as a list rather than a set.
 *
 * npm then drops any pattern a surviving negation names, before globbing. That step is an
 * optimization there ("to avoid unnecessary crawling") and redundant here, because the same
 * negations are applied to the expanded directories anyway — a literal pattern for an excluded
 * directory returns nothing either way. Left out rather than carried as logic no test can
 * distinguish. */
const selectPatterns = (declared: readonly DeclaredPattern[]): Selection => {
  const walked = declared.reduce<Selection>(
    (state, entry) =>
      isNegatedPattern(entry.pattern)
        ? { negations: [...state.negations, entry.pattern], patterns: state.patterns }
        : {
            // Every remembered negation this pattern NAMES is cancelled by it.
            negations: state.negations.filter((negation) => !cancels(entry.pattern, negation)),
            patterns: [...state.patterns, entry],
          },
    { negations: [], patterns: [] },
  );
  return {
    negations: walked.negations,
    // npm's last step: a positive pattern that a SURVIVING negation names is dropped outright,
    // before anything is globbed. NOT redundant with excluding the expanded directories, which is
    // how it was once mistaken for an optimization and removed: `!packages/?` names the pattern
    // STRING `packages/*` — the `?` matches its literal `*` — without naming any directory that
    // glob would produce. npm returns nothing for that declaration; testing only directories
    // returns everything.
    //
    // pnpm has no equivalent: asked directly, it keeps both packages there. Hence npm's rule only.
    patterns: walked.patterns.filter(
      (entry) => !walked.negations.some((negation) => cancels(entry.pattern, negation)),
    ),
  };
};

/** Whether a surviving negation names this directory. Decided from the plans alone, so it can be
 * applied before a candidate's manifest is ever opened — an excluded directory must not be able to
 * contribute a diagnostic about a package nobody asked for. */
/** npm's `getGlobPattern`: every pattern gets a trailing separator before it reaches the glob, so
 * that it can only match directories. Applied here too, and it is what makes this step's answer
 * differ from the cancellation step's — `!packages/cli/` rules out `packages/cli` here, while a
 * later `packages/cli` does NOT cancel it there. */
const asDirectoryPattern = (pattern: string): string =>
  pattern.endsWith('/') ? pattern : `${pattern}/`;

const excludedBy = (negations: readonly string[], dir: string): boolean =>
  negations.some((negation) =>
    matchesPattern(asDirectoryPattern(dir), asDirectoryPattern(negatedBody(negation))),
  );

const SUBTREE_SUFFIX = '/**';

/** Whether one negation excludes EVERYTHING below `dir` — a stronger claim than `has`, and the
 * only one that justifies not walking a subtree at all.
 *
 * Only the `<prefix>/**` form makes it, and the test is on the negation's own shape rather than on
 * matching a constructed path. Asking `minimatch('<dir>/**', negation)` looks equivalent and is
 * not: in the SUBJECT string `**` is ordinary text, so `packages/group/*` "matches"
 * `packages/group/**` and a single-level exclusion would prune every descendant it does not
 * exclude. Excluding a package directory is not the same as excluding what is under it, and refs
 * follows the resolvers on that.
 *
 * Written as a suffix test rather than a glob: `<prefix>/**` is the literal spelling both
 * resolvers document, and inferring the intent of any other shape would be guessing. */
const coversSubtree = (negation: string, dir: string): boolean => {
  const body = negatedBody(negation);
  return (
    body.endsWith(SUBTREE_SUFFIX) && matchesPattern(dir, body.slice(0, -SUBTREE_SUFFIX.length))
  );
};

/** The exclusion predicates one selection's negations impose. Exported so tests drive the real
 * rules: a test that restates them with its own matcher proves nothing about what ships. */
const excludedDirsFor = (negations: readonly string[]): ExcludedDirs => ({
  coversSubtree: (dir: string): boolean =>
    negations.some((negation) => coversSubtree(negation, dir)),
  has: (dir: string): boolean => excludedBy(negations, dir),
});

const collect = (results: readonly ExpandResult[]): ExpandResult => {
  const dirs = new Set<string>();
  const diagnostics: WorkspaceDiagnostic[] = [];
  for (const result of results) {
    result.dirs.forEach((dir) => dirs.add(dir));
    diagnostics.push(...result.diagnostics);
  }
  return { diagnostics, dirs: [...dirs] };
};

/** One declaration's patterns, under its own resolver's rules.
 *
 * Only the INCLUSIVE patterns face a shape restriction. They have to be walked, and this scanner
 * expands one level; a negation is only ever matched, and the matcher handles every shape — so
 * `!packages/{a,b}` excludes what it names even though `packages/{a,b}` could not be expanded. */
const expandSelection = async (
  repoDir: string,
  selection: Selection,
  budget: ScanBudget,
): Promise<ExpandResult> => {
  const { negations, patterns } = selection;
  const excluded = excludedDirsFor(negations);
  const chosen = collect(
    await Promise.all(
      patterns.map((entry) =>
        // `body` is what gets classified and matched; `locator` is what a diagnostic about the
        // pattern names, in place of its text (`DeclaredPattern`).
        expandGlobPattern(
          repoDir,
          { body: negatedBody(entry.pattern), locator: entry.locator },
          { budget, excluded },
        ),
      ),
    ),
  );
  return { diagnostics: chosen.diagnostics, dirs: chosen.dirs };
};

/** Both declarations, each under its own rules, unioned — which is how the scanner has always
 * treated them: neither file takes precedence, they simply add up. What changed is that each one's
 * negations now apply to its own patterns rather than to the merged list. */
const expandPatterns = async (
  repoDir: string,
  declared: { npm: readonly DeclaredPattern[]; pnpm: readonly DeclaredPattern[] },
): Promise<ExpandResult> => {
  const fromNpm = selectPatterns(declared.npm);
  const fromPnpm = selectPnpmPatterns(declared.pnpm);
  // ONE budget for the whole scan, both declarations included. Per-pattern budgets multiply with
  // the number of declarations and charge overlapping trees again for each — a repository
  // declaring three recursive patterns over intersecting directories would pay three times for the
  // same walk, which is the opposite of a bound.
  const budget = newScanBudget();
  const expanded = await Promise.all([
    expandSelection(repoDir, fromNpm, budget),
    expandSelection(repoDir, fromPnpm, budget),
  ]);
  return collect(expanded);
};

const detectWorkspacePackagesDetailed = async (repoDir: string): Promise<WorkspaceScan> => {
  const declared = await readDeclarations(repoDir);
  if (declared.npm.length === 0 && declared.pnpm.length === 0) {
    // No workspaces declared: an ordinary single-package repo, whose empty scan is the correct
    // answer and whose `no_workspace_declaration` diagnostic is what stops a caller concluding
    // anything from it. The root is deliberately NOT probed here — `refs add`'s npm fallback owns
    // this shape, registering the package at the packument's directory or `.`, and a root probe
    // would suppress that fallback with a locator it did not choose.
    return {
      diagnostics: sortDiagnostics([...declared.diagnostics, { kind: 'no_workspace_declaration' }]),
      packages: [],
      versions: {},
    };
  }

  const expansion = await expandPatterns(repoDir, declared);
  const [root, expanded] = await Promise.all([
    probeRootPackage(repoDir),
    Promise.all(expansion.dirs.map((dir) => probePackageDir(repoDir, dir))),
  ]);
  const partitioned = partitionProbes([...root, ...expanded]);

  return {
    diagnostics: sortDiagnostics([
      ...declared.diagnostics,
      ...expansion.diagnostics,
      ...partitioned.diagnostics,
    ]),
    packages: withoutClaimedRoot(deduplicateAndSort(partitioned.packages)),
    versions: partitioned.versions,
  };
};

/** The packages a scan selected, without its diagnostics.
 *
 * `refs add` used to call this, and no longer does: dropping the diagnostics there meant a
 * repository whose declared workspaces could not be fully inspected produced a proposal with
 * missing members and nothing to say why — and a named root makes such a proposal look complete
 * (#106). No production caller remains; what is left is tests that genuinely only want the
 * selection. */
const detectWorkspacePackages = async (repoDir: string): Promise<WorkspacePackage[]> => {
  const scan = await detectWorkspacePackagesDetailed(repoDir);
  return scan.packages;
};

export { detectWorkspacePackages, detectWorkspacePackagesDetailed, excludedDirsFor };
export { readRootPackage, withoutClaimedRoot } from './workspaces-root.ts';
// Re-exported here rather than from `workspaces-patterns.ts` directly: a consumer that gets a
// scan from this module needs the predicate that says whether it may be trusted, and the two
// belong together in the public surface.
export { scanIsReliable, scanSearchedSomewhere } from './workspaces-patterns.ts';
export type {
  WorkspaceDiagnostic,
  WorkspacePackage,
  WorkspaceScan,
} from './workspaces-patterns.ts';
