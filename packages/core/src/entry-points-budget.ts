import type { TargetNode } from './entry-points.ts';

// The breadth bound on reading an entry-point declaration, split from `entry-points.ts` for the
// 300-line cap.

// Depth is not the only axis: a manifest is third-party content, and every target in it costs a
// probe and every node a place in the reply. Every node counts against this, probed or not. The
// largest real declarations measured: date-fns 4.1.0 at 5183 nodes, @mui/material at 1561. Past
// this the declaration is reported as unreadable rather than probed or truncated.
const ENTRY_POINT_BUDGET = 16_384;
const BUDGET_EXCEEDED_REASON = 'entry_points_budget_exceeded';

type Target = Extract<TargetNode, { kind: 'target' }>;

/** One walk over one manifest: the nodes it may still visit, and the targets it found to probe. */
type Walk = { remaining: number; targets: Target[] };

/** Stops the whole walk; `readEntryPoints` reports the code as the reason. */
const exceeded = (): Error =>
  Object.assign(new Error(BUDGET_EXCEEDED_REASON), { code: BUDGET_EXCEEDED_REASON });

/** Rejects a container wider than the budget still allows before anything in it is built: every
 * member costs at least one node, so the walk could not finish. */
const fits = <Members extends readonly unknown[]>(walk: Walk, members: Members): Members => {
  if (members.length > walk.remaining) {
    throw exceeded();
  }
  return members;
};

/** Own entries in declared order, read only until the map is known to be too wide, so a huge map
 * is never copied whole. */
const boundedEntries = (walk: Walk, value: object): [string, unknown][] => {
  const entries: [string, unknown][] = [];
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      entries.push([key, (value as Record<string, unknown>)[key]]);
      fits(walk, entries);
    }
  }
  return entries;
};

/** Charges one node to the walk. Past the budget the whole walk stops, before a single target is
 * probed. */
const charge = (walk: Walk): void => {
  walk.remaining -= 1;
  if (walk.remaining < 0) {
    throw exceeded();
  }
};

export { ENTRY_POINT_BUDGET, boundedEntries, charge, fits };
export type { Target, Walk };
