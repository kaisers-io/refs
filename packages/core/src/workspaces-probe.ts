// Probing one candidate directory into either a package or a diagnostic. Split from
// `workspaces.ts` to keep each file focused: this one owns "what is at this path", while
// `workspaces.ts` owns pattern expansion and orchestration.
import { MANIFEST_MAX_BYTES, assertRegularFile, readRegularFile } from './fs-bounded-read.ts';
import type {
  PackageManifestInfo,
  Place,
  WorkspaceDiagnostic,
  WorkspacePackage,
} from './workspaces-patterns.ts';
import {
  extractPackageName,
  extractPackageVersion,
  parseJsonManifest,
} from './workspaces-parse.ts';
import { join, posix } from 'node:path';
import { CURRENT_DIR_SEGMENT } from './workspaces-shapes.ts';
import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { resolveInside } from './fs-containment.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import { toWorkspacePackage } from './workspaces-patterns.ts';

type ProbedDir = {
  diagnostic?: WorkspaceDiagnostic;
  pkg?: WorkspacePackage;
  /** The probed manifest's own `version`, carried beside the package rather than on it — see
   * `WorkspaceScan.versions`. */
  version?: string;
};

// Reads a candidate's package.json and extracts its name and version. Resolution happens before
// the read, so a manifest symlinked out of the repo is refused without its contents being touched.
const readPackageInfo = async (
  repoDir: string,
  packageDir: string,
): Promise<PackageManifestInfo | undefined> => {
  const located = await resolveInside(repoDir, join(packageDir, 'package.json'));
  if (located.kind !== 'inside') {
    return undefined;
  }
  try {
    const data = parseJsonManifest(
      await readRegularFile(located.real, MANIFEST_MAX_BYTES),
    ) as Record<string, unknown>;
    return { name: extractPackageName(data), version: extractPackageVersion(data) };
  } catch {
    return undefined;
  }
};

// One candidate directory -> either a package or a diagnostic. Keeps both things the old
// `processSinglePackageDir` did: the containment guard (a textually safe path component can
// still be a symlink out of the repo) and the repo-relative/absolute argument split —
// `toWorkspacePackage` gets the repo-RELATIVE `packageDir` (it becomes the stored `path`),
// `readPackageInfo` the ABSOLUTE path.
const probePackageDir = async (repoDir: string, packageDir: string): Promise<ProbedDir> => {
  const info = await readPackageInfo(repoDir, join(repoDir, packageDir));
  if (info === undefined) {
    return { diagnostic: { kind: 'manifest_unreadable', path: packageDir } };
  }

  const pkg = toWorkspacePackage(packageDir, info);
  if (pkg !== undefined && info.version !== undefined) {
    return { pkg, version: info.version };
  }
  if (pkg === undefined) {
    // The manifest read fine; it just declares no usable `name`. Its own kind, and deliberately
    // NOT one that makes a scan unreliable: identity here is the package name, so a manifest
    // without one cannot be the package anyone asked for. Nothing is hidden by it.
    return { diagnostic: { kind: 'manifest_missing_name', path: packageDir } };
  }
  return { pkg };
};

// At most this many candidates are probed at once. A pattern can select any number of them, and
// an unbounded fan-out holds a descriptor and a manifest per candidate at the same time.
const PROBE_CONCURRENCY = 16;

/** `probe` over `items`, in order, at most `PROBE_CONCURRENCY` at a time. */
const mapBounded = async <Item, Result>(
  items: readonly Item[],
  probe: (item: Item) => Promise<Result>,
): Promise<Result[]> => {
  const results: Result[] = [];
  for (let start = 0; start < items.length; start += PROBE_CONCURRENCY) {
    const batch = items.slice(start, start + PROBE_CONCURRENCY);
    // eslint-disable-next-line no-await-in-loop -- one bounded batch at a time, see above
    results.push(...(await Promise.all(batch.map((item) => probe(item)))));
  }
  return results;
};

/** Every candidate directory probed, bounded as `mapBounded` describes. */
const probePackageDirs = (repoDir: string, packageDirs: readonly string[]): Promise<ProbedDir[]> =>
  mapBounded(packageDirs, (packageDir) => probePackageDir(repoDir, packageDir));

/** Declared versions, keyed by the package path they were read at. A probe with a package but no
 * version simply contributes nothing — see `WorkspaceScan.versions`. */
const versionsOf = (probed: readonly ProbedDir[]): Record<string, string> =>
  Object.fromEntries(
    probed.flatMap((item) =>
      item.pkg === undefined || item.version === undefined ? [] : [[item.pkg.path, item.version]],
    ),
  );

// Split the probe results into the packages found, their declared versions, and the reasons the
// rest were not.
const partitionProbes = (
  probed: readonly ProbedDir[],
): {
  diagnostics: WorkspaceDiagnostic[];
  packages: WorkspacePackage[];
  versions: Record<string, string>;
} => {
  const diagnostics: WorkspaceDiagnostic[] = [];
  const packages: WorkspacePackage[] = [];
  for (const item of probed) {
    if (item.diagnostic !== undefined) {
      diagnostics.push(item.diagnostic);
    }
    if (item.pkg !== undefined) {
      packages.push(item.pkg);
    }
  }
  return { diagnostics, packages, versions: versionsOf(probed) };
};

type ExpandResult = {
  diagnostics: WorkspaceDiagnostic[];
  dirs: string[];
};

// A base directory the pattern names but that is not there is normal, not a failure.
const MISSING_DIR_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR']);

// Three outcomes for one candidate directory, because the caller has to tell them apart:
//   'manifest'  — a readable package.json is there; this is a package candidate
//   'none'      — no manifest here; not a package, and nothing worth reporting
//   'rejected'  — the manifest resolves outside the repo, or could not be read at all
// The old boolean collapsed the last two, which is why a symlinked-out candidate used to vanish
// silently instead of marking the scan incomplete.
type CandidateProbe = 'manifest' | 'none' | 'rejected';

const probeCandidateDir = async (repoDir: string, dirPath: string): Promise<CandidateProbe> => {
  const located = await resolveInside(repoDir, join(dirPath, 'package.json'));
  if (located.kind === 'missing') {
    return 'none';
  }
  if (located.kind !== 'inside') {
    return 'rejected';
  }
  // Opened and type-checked, not read: `probePackageDir` reads it once, under the size cap, and
  // reports it unreadable there if it is too large.
  try {
    await assertRegularFile(located.real);
    return 'manifest';
  } catch {
    return 'rejected';
  }
};

// `readdir` as a result rather than an exception, so the caller can classify the failure code
// instead of catching blind.
const tryReaddir = async (path: string): Promise<{ code: string } | { entries: Dirent[] }> => {
  try {
    return { entries: await readdir(path, { withFileTypes: true }) };
  } catch (error) {
    return { code: (error as NodeJS.ErrnoException).code ?? '' };
  }
};

// Probe every child directory of an expanded glob base and split the outcome. A candidate
// rejected for containment IS reported — it is a directory the pattern selected that we refused
// to look inside, so the scan may be missing a package. A candidate that simply holds no
// manifest is not a package at all and reports nothing.
/** An options object rather than four positional arguments: the suffix joined the other three when
 * a wildcard stopped having to sit in the last segment, and four positionals exceed the repo's
 * parameter limit. Bounded as `mapBounded` describes. */
const probeAll = (opts: {
  entries: readonly Dirent[];
  fullPath: string;
  repoDir: string;
  suffix: string;
}): Promise<CandidateProbe[]> =>
  mapBounded(opts.entries, (entry) =>
    probeCandidateDir(opts.repoDir, join(opts.fullPath, entry.name, opts.suffix)),
  );

// The entry names whose probe result satisfies `keep`, in input order.
const pick = (
  entries: readonly Dirent[],
  probes: readonly CandidateProbe[],
  keep: (probe: CandidateProbe | undefined) => boolean,
): string[] => entries.filter((_entry, index) => keep(probes[index])).map((entry) => entry.name);

const probeChildren = async (opts: {
  baseDir: string;
  dirs: readonly Dirent[];
  fullPath: string;
  locator: string;
  repoDir: string;
  suffix: string;
  symlinks: readonly Dirent[];
}): Promise<ExpandResult> => {
  const { baseDir, dirs, fullPath, repoDir, suffix, symlinks } = opts;
  // The one place a candidate's repo-relative path is built here — used for the diagnostics AND
  // for the directories handed back. Two constructions of the same string is how a suffix gets
  // applied to one and forgotten by the other.
  const relPath = (name: string): string =>
    posix.join(baseDir === CURRENT_DIR_SEGMENT ? '' : baseDir, name, suffix);
  // Where a fault is. Without a suffix the candidate is a directory `readdir` returned, so its
  // path was observed. With one, the path below the child was built from the declaration, so the
  // fault names the declaration's locator and the child that WAS observed.
  const diagnosticAt = <Kind extends 'candidate_not_inspected' | 'manifest_unreadable'>(
    kind: Kind,
    name: string,
  ): { kind: Kind } & Place =>
    suffix === ''
      ? { kind, path: relPath(name) }
      : {
          kind,
          locator: opts.locator,
          path: posix.join(baseDir === CURRENT_DIR_SEGMENT ? '' : baseDir, name),
        };

  const probes = await probeAll({ entries: dirs, fullPath, repoDir, suffix });
  const linkProbes = await probeAll({ entries: symlinks, fullPath, repoDir, suffix });

  return {
    diagnostics: [
      ...pick(dirs, probes, (probe) => probe === 'rejected').map((name) =>
        diagnosticAt('manifest_unreadable', name),
      ),
      // Symlinked entries never become candidates (see the caller). Only the ones that WOULD
      // have been a package are reported: a symlink to something without a manifest is not a
      // missed package and stays silent, so incidental links never make a scan unreliable.
      ...pick(symlinks, linkProbes, (probe) => probe !== 'none').map((name) =>
        diagnosticAt('candidate_not_inspected', name),
      ),
    ],
    dirs: pick(dirs, probes, (probe) => probe === 'manifest').map((name) => relPath(name)),
  };
};

export {
  MISSING_DIR_CODES,
  PROBE_CONCURRENCY,
  mapBounded,
  partitionProbes,
  probeCandidateDir,
  probeChildren,
  probePackageDir,
  probePackageDirs,
  tryReaddir,
};
export type { ExpandResult, ProbedDir };
