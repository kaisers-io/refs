import { PROBE_CONCURRENCY, mapBounded } from '../src/workspaces-probe.ts';
import { describe, expect, it } from 'vitest';
import { setImmediate } from 'node:timers/promises';

// A pattern can select any number of candidate directories, and each probe holds a descriptor and
// a manifest while it runs. The bound is what keeps one repository from opening all of them at
// once.

const CANDIDATES = 48;

describe('probing many candidates', () => {
  it('never has more than PROBE_CONCURRENCY probes in flight, and keeps input order', async () => {
    expect.hasAssertions();
    let inFlight = 0;
    let peak = 0;
    const probe = async (item: number): Promise<number> => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await setImmediate();
      inFlight -= 1;
      return item;
    };
    const items = Array.from({ length: CANDIDATES }, (_unused, index) => index);
    await expect(mapBounded(items, probe)).resolves.toStrictEqual(items);
    expect(peak).toBe(PROBE_CONCURRENCY);
  });
});
