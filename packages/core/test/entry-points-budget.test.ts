import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { ENTRY_POINT_BUDGET } from '../src/entry-points-budget.ts';
import { join } from 'node:path';
import { readEntryPoints } from '../src/entry-points.ts';
import { resolveInside } from '../src/fs-containment.ts';
import { tmpdir } from 'node:os';

// A manifest is third-party content, and its `exports` map has no size limit of its own. Every
// declared target costs a filesystem probe and every node a place in the reply, so a declaration
// far larger than any real package's must stop before probing anything.

vi.mock(import('../src/fs-containment.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, resolveInside: vi.fn<typeof actual.resolveInside>(actual.resolveInside) };
});

const resolveInsideMock = vi.mocked(resolveInside);

const OVERSIZED = ENTRY_POINT_BUDGET + ENTRY_POINT_BUDGET;
const MAX_IN_FLIGHT = 64;
const SPREAD = 200;
// eslint-disable-next-line unicorn/no-null -- an exclusion IS a null in the manifest
const EXCLUDED = null;

const freshPackage = (manifest: Record<string, unknown>): string => {
  // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
  const dir = mkdtempSync(join(tmpdir(), 'refs-entry-'));
  // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  return dir;
};

const subpaths = (count: number, value: (index: number) => unknown): Record<string, unknown> =>
  Object.fromEntries(
    Array.from({ length: count }, (_unused, index) => [`./m${index}`, value(index)]),
  );

const OVERFLOW = {
  entries: [],
  manifest: 'package.json',
  reason: 'entry_points_budget_exceeded',
  status: 'unverifiable',
};

describe('a declaration larger than any real package', () => {
  it('is reported as unverifiable without probing a single target', async () => {
    expect.hasAssertions();
    const dir = freshPackage({
      exports: subpaths(OVERSIZED, (index) => `./m${index}.js`),
      name: 'p',
    });
    resolveInsideMock.mockClear();

    const report = await readEntryPoints(dir, 'p');

    expect(report).toStrictEqual(OVERFLOW);
    // The only call locates the manifest itself.
    expect(resolveInsideMock.mock.calls.map(([, target]) => target)).toStrictEqual([
      join(dir, 'package.json'),
    ]);
  });

  it('counts nodes that are not file targets', async () => {
    expect.hasAssertions();
    // Exclusions and condition maps cost no probe but still cost a place in the reply.
    const dir = freshPackage({ exports: subpaths(OVERSIZED, () => EXCLUDED), name: 'p' });
    const nested = freshPackage({ exports: subpaths(OVERSIZED, () => ({ node: {} })), name: 'p' });
    const wide = freshPackage({
      exports: { '.': Array.from({ length: OVERSIZED }, () => EXCLUDED) },
      name: 'p',
    });

    await expect(readEntryPoints(dir, 'p')).resolves.toStrictEqual(OVERFLOW);
    await expect(readEntryPoints(nested, 'p')).resolves.toStrictEqual(OVERFLOW);
    await expect(readEntryPoints(wide, 'p')).resolves.toStrictEqual(OVERFLOW);
  });

  it('overflows at one node past the budget', async () => {
    expect.hasAssertions();
    const dir = freshPackage({
      exports: subpaths(ENTRY_POINT_BUDGET, () => EXCLUDED),
      main: 'index.js',
      name: 'p',
    });

    await expect(readEntryPoints(dir, 'p')).resolves.toStrictEqual(OVERFLOW);
  });
});

describe('a declaration within the budget', () => {
  it('reports a declaration of exactly the budget in full, in declared order', async () => {
    expect.hasAssertions();
    const count = ENTRY_POINT_BUDGET - 1;
    const dir = freshPackage({
      exports: subpaths(count, () => EXCLUDED),
      main: 'index.js',
      name: 'p',
    });

    const report = await readEntryPoints(dir, 'p');

    expect(report.status).toBe('complete');
    expect(report.entries.map((entry) => entry.subpath)).toStrictEqual([
      ...Object.keys(subpaths(count, () => EXCLUDED)),
      '.',
    ]);
  });

  it('accepts a map exactly as wide as the budget', async () => {
    expect.hasAssertions();
    const exactlyWide = freshPackage({
      exports: subpaths(ENTRY_POINT_BUDGET, () => EXCLUDED),
      name: 'p',
    });
    const exactlyLong = freshPackage({
      exports: { '.': Array.from({ length: ENTRY_POINT_BUDGET - 1 }, () => EXCLUDED) },
      name: 'p',
    });

    await expect(readEntryPoints(exactlyWide, 'p')).resolves.toHaveProperty('status', 'complete');
    await expect(readEntryPoints(exactlyLong, 'p')).resolves.toHaveProperty('status', 'complete');
  });
});

describe('probing the targets of a declaration', () => {
  it('keeps a bounded number of probes in flight', async () => {
    expect.hasAssertions();
    const dir = freshPackage({ exports: subpaths(SPREAD, (index) => `./m${index}.js`), name: 'p' });
    // The spy was created around the real function, so its implementation IS the real one.
    const real = resolveInsideMock.getMockImplementation() as typeof resolveInside;
    const counter = { inFlight: 0, peak: 0 };
    resolveInsideMock.mockImplementation(async (root, target) => {
      counter.inFlight += 1;
      counter.peak = Math.max(counter.peak, counter.inFlight);
      try {
        return await real(root, target);
      } finally {
        counter.inFlight -= 1;
      }
    });

    const report = await readEntryPoints(dir, 'p');
    resolveInsideMock.mockImplementation(real);

    expect(report.entries).toHaveLength(SPREAD);
    expect(counter.peak).toBeLessThanOrEqual(MAX_IN_FLIGHT);
  });
});
