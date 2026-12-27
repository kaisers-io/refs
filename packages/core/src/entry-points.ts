import { ENTRY_POINT_BUDGET, boundedEntries, charge, fits } from './entry-points-budget.ts';
import { MALFORMED_MANIFEST_REASON, parseJsonManifest } from './workspaces-parse.ts';
import { MANIFEST_MAX_BYTES, readRegularFile } from './fs-bounded-read.ts';
import type { Target, Walk } from './entry-points-budget.ts';
import { absenceIsInside, resolveInside } from './fs-containment.ts';
import { join } from 'node:path';
import { stat } from 'node:fs/promises';

// What a package's manifest DECLARES as its entry points, and what is actually there.
//
// The question this answers is the one an agent asks immediately after `refs resolve` hands it a
// directory: which file do I open? The manifest's own answer is frequently wrong in a source
// checkout, because a source checkout is not built — measured on the repositories refs tracks,
// zod's `types`/`import`/`require` all point at files that do not exist, and astro's `.` points at
// `dist/index.js`, which does not either. Nothing in either manifest says where the source is;
// zod happens to declare a non-standard `@zod/source` condition that does, and that is only
// visible if every condition is reported rather than the standard ones.
//
// So this REPORTS a declaration; it does not resolve one. Resolving means choosing conditions, and
// which condition is right depends on the consumer — a decision refs has no standing to make, and
// the reason no resolver library appears here. `resolve.exports` and `resolve-pkg-maps` both
// require the caller to supply the conditions; that is precisely the input refs does not have.
//
// Prior art for the observation half: publint's `FILE_DOES_NOT_EXIST` checks the same thing for a
// package about to be published, where an absent target IS a defect. Here it is the ordinary case,
// which is why nothing in this file calls it one.

/** What was observed at a declared target. A boolean would force unrelated outcomes together: "the
 * file is not there" and "I was not allowed to look" send a reader to different places, and
 * `not_checked` is neither — it is a shape this does not interpret. */
type TargetObservation = 'absent' | 'directory' | 'file' | 'not_checked' | 'unverifiable';

/** One node of a declaration, preserving the structure Node gives it meaning by.
 *
 * Condition ORDER decides resolution — publint lints for `types` first and `default` last — so the
 * branches are an ordered array, never an object whose keys a consumer might sort. Alternatives are
 * their own node for the same reason: `["./missing.js", "./existing.js"]` does NOT mean "the first
 * one that exists". Node takes the first string; an absent file does not fall through. Flattening
 * the two into one list would imply a fallback that does not happen. */
type TargetNode =
  | { alternatives: TargetNode[]; kind: 'alternatives' }
  | { branches: { condition: string; value: TargetNode }[]; kind: 'conditions' }
  | { kind: 'excluded' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'target'; observed: TargetObservation; target: string };

type EntryPoint = { from: string; subpath: string; value: TargetNode };

/** `status` is about reading the DECLARATION, not about the package's health and not about whether
 * every target was found. `unverifiable` means the manifest could not be read or parsed, or declares
 * more than this reports on — never an empty `entries` presented as "this package declares none". */
type EntryPoints = {
  entries: EntryPoint[];
  manifest: string;
  reason?: string;
  status: 'complete' | 'unverifiable';
};

const MANIFEST_FILE = 'package.json';
// A declaration nested deeper than this is not something this reports on; it says so rather than
// walking further.
const MAX_DEPTH = 8;
const PROBE_CONCURRENCY = 64;

/** A relative target this will inspect: `./` plus a path, with nothing that would make a naive join
 * look somewhere else.
 *
 * Export targets are relative URLs, not filesystem paths — `./package%2Ejson` names
 * `package.json`, and statting the literal would report an absence about a file that is there.
 * Decoding one correctly means taking on the rest of URL target semantics, including the forms
 * Node rejects outright, so an encoded target is reported as declared and NOT probed. A query, a
 * fragment and an absolute or protocol-ish form are the same answer for the same reason: claiming
 * something about the wrong filename is worse than saying the shape was not interpreted.
 *
 * Whitespace is excluded for the same reason: URL resolution strips a trailing space, so
 * `./package.json ` names `package.json` and probing the literal reports an absence about a file
 * that is there.
 *
 * This costs a little over-caution on the legacy fields, where `%` and a space are ordinary
 * characters in a filename. A
 * `not_checked` there is a shape nobody looked at, which is true; the alternative is a confident
 * claim about a name that was never resolved. */
const PROBEABLE = /^\.\/[^\s%?#\\]*$/u;

const RELATIVE_PREFIX = './'.length;

/** What is at a resolved path, or why that could not be said. */
const observeReal = async (real: string): Promise<TargetObservation> => {
  try {
    const stats = await stat(real);
    return stats.isDirectory() ? 'directory' : 'file';
  } catch {
    return 'unverifiable';
  }
};

const observe = async (packageDir: string, target: string): Promise<TargetObservation> => {
  if (!PROBEABLE.test(target) || target.includes('*')) {
    return 'not_checked';
  }
  const path = join(packageDir, target.slice(RELATIVE_PREFIX));
  const located = await resolveInside(packageDir, path);
  if (located.kind === 'inside') {
    return observeReal(located.real);
  }
  if (located.kind !== 'missing') {
    return 'unverifiable';
  }
  return (await absenceIsInside(packageDir, path)) ? 'absent' : 'unverifiable';
};

/** The two container shapes, each preserving what gives it meaning: alternatives keep their order
 * because Node takes the first string, conditions keep theirs because resolution walks them in
 * order. */
const containerFor = (walk: Walk, value: object, depth: number): TargetNode =>
  Array.isArray(value)
    ? {
        alternatives: fits(walk, value).map((item) => nodeFor(walk, item, depth + 1)),
        kind: 'alternatives',
      }
    : {
        branches: boundedEntries(walk, value).map(([condition, nested]) => ({
          condition,
          value: nodeFor(walk, nested, depth + 1),
        })),
        kind: 'conditions',
      };

/** A target, recorded for probing once the whole declaration is known to be within budget. */
const targetFor = (walk: Walk, value: string): Target => {
  const target: Target = { kind: 'target', observed: 'not_checked', target: value };
  walk.targets.push(target);
  return target;
};

/** The declaration's structure, built without touching the filesystem. */
const nodeFor = (walk: Walk, value: unknown, depth: number): TargetNode => {
  charge(walk);
  if (value === null) {
    // A legal declaration, and a meaningful one: it excludes a subpath a pattern would otherwise
    // cover. Dropping it would report the opposite of what the manifest says.
    return { kind: 'excluded' };
  }
  if (depth > MAX_DEPTH) {
    return { kind: 'unsupported', reason: 'nested deeper than this reports on' };
  }
  if (typeof value === 'string') {
    return targetFor(walk, value);
  }
  return typeof value === 'object'
    ? containerFor(walk, value, depth)
    : { kind: 'unsupported', reason: `unexpected ${typeof value}` };
};

/** npm's own legacy entry fields, reported BESIDE `exports` rather than instead of it.
 *
 * Suppressing them where `exports` exists would be enforcing a resolver's precedence, which is a
 * decision about what a consumer will do — and the consumer here is an agent reading source, not
 * Node. Each keeps the field it came from, so nobody has to infer it from position. */
const LEGACY_FIELDS = ['main', 'module', 'types', 'typings'] as const;

const legacyEntries = (walk: Walk, manifest: Record<string, unknown>): EntryPoint[] =>
  LEGACY_FIELDS.filter((field) => typeof manifest[field] === 'string').map((field) => ({
    from: field,
    subpath: '.',
    value: nodeFor(walk, normalizeLegacy(manifest[field] as string), 0),
  }));

/** `main` is written without the `./` that `exports` requires — `dist/index.js` and
 * `./dist/index.js` name the same file — so a bare relative path is brought to the one form the
 * probe understands.
 *
 * An ABSOLUTE one is left exactly as written. Prefixing it produces `.//package.json`, which the
 * probe then resolves to the package's own manifest and reports as present: a declared location
 * changed into a different one, with evidence attached. Left alone it fails the probe's shape test
 * and is reported as declared but not inspected, which is what it is. */
const normalizeLegacy = (target: string): string =>
  target.startsWith('/') || target.startsWith('./') || target.startsWith('../')
    ? target
    : `./${target}`;

const exportEntries = (walk: Walk, exported: unknown): EntryPoint[] => {
  if (typeof exported === 'string' || Array.isArray(exported)) {
    // The sugar form: `exports` is the `.` target itself.
    return [{ from: 'exports', subpath: '.', value: nodeFor(walk, exported, 0) }];
  }
  if (exported === undefined) {
    return [];
  }
  if (typeof exported !== 'object' || exported === null) {
    // A declaration this does not interpret is still a declaration. Dropping it would turn
    // `"exports": 42` into the assertion that this package declares no entry points — the same
    // shape nested under `"."` already reports itself as unsupported.
    return [{ from: 'exports', subpath: '.', value: nodeFor(walk, exported, 0) }];
  }
  const entries = boundedEntries(walk, exported);
  // A map whose keys are conditions rather than subpaths is also the `.` target. The distinction
  // is npm's own: a subpath starts with `.`.
  if (entries.length > 0 && !entries.some(([key]) => key.startsWith('.'))) {
    return [{ from: 'exports', subpath: '.', value: nodeFor(walk, exported, 0) }];
  }
  return entries.map(([subpath, value]) => ({
    from: 'exports',
    subpath,
    value: nodeFor(walk, value, 0),
  }));
};

/** Observes every collected target, a few at a time: the walk already bounded how many there are,
 * and this bounds how many are in flight. */
const probeAll = async (packageDir: string, targets: Target[]): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let item = targets[next]; item !== undefined; item = targets[next]) {
      next += 1;
      // eslint-disable-next-line no-await-in-loop -- the worker count is what bounds concurrency
      item.observed = await observe(packageDir, item.target);
    }
  };
  await Promise.all(Array.from({ length: PROBE_CONCURRENCY }, worker));
};

/** The declaration within budget, with every target observed; throws past the budget. */
const declared = async (
  packageDir: string,
  manifest: Record<string, unknown>,
): Promise<EntryPoint[]> => {
  const walk: Walk = { remaining: ENTRY_POINT_BUDGET, targets: [] };
  const entries = [...exportEntries(walk, manifest['exports']), ...legacyEntries(walk, manifest)];
  await probeAll(packageDir, walk.targets);
  return entries;
};

/** Every entry point a package declares, with what is at each target.
 *
 * `packageDir` is the VERIFIED package directory — the one `resolve` established by reading the
 * manifest's name, not the configured path it started from. Attaching declarations to a directory
 * whose identity was never confirmed would describe some other package.
 *
 * `expectedName` re-establishes that identity from the same parsed document the declarations come
 * out of. Verification's read and this one are two reads, not one snapshot: a sync in between can
 * replace the package, and without this the answer would be another package's entry points under a
 * `verified` verdict. */
const readEntryPoints = async (packageDir: string, expectedName: string): Promise<EntryPoints> => {
  const located = await resolveInside(packageDir, join(packageDir, MANIFEST_FILE));
  if (located.kind !== 'inside') {
    return { entries: [], manifest: MANIFEST_FILE, reason: located.kind, status: 'unverifiable' };
  }
  try {
    const manifest = parseJsonManifest(
      await readRegularFile(located.real, MANIFEST_MAX_BYTES),
    ) as Record<string, unknown>;
    if (manifest['name'] !== expectedName) {
      // The SAME parsed document that supplies the declarations has to be the one that identifies
      // the package. Verification read this manifest a moment earlier; a sync replacing it between
      // the two reads would otherwise hand back another package's entry points under a `verified`
      // answer — the two reads are not one snapshot, and only this check makes them agree.
      return {
        entries: [],
        manifest: MANIFEST_FILE,
        reason: 'manifest no longer names this package',
        status: 'unverifiable',
      };
    }
    return {
      entries: await declared(packageDir, manifest),
      manifest: MANIFEST_FILE,
      status: 'complete',
    };
  } catch (error) {
    // Valid JSON is not the same as a manifest this can read, and a declaration past the budget is
    // not one this reads either. Each answer is "could not look", never "declares none".
    return {
      entries: [],
      manifest: MANIFEST_FILE,
      reason: (error as NodeJS.ErrnoException).code ?? MALFORMED_MANIFEST_REASON,
      status: 'unverifiable',
    };
  }
};

export { MANIFEST_FILE, readEntryPoints };
export type { EntryPoint, EntryPoints, TargetNode, TargetObservation };
