import { EXIT, readConfig, zRefKey } from '@kaisers-io/refs-core';
import {
  INNER,
  OUTER,
  entryFor,
  pathOf,
  refs,
  treeOf,
  withSetup,
} from '../helpers/ref-overlap-support.ts';
import { describe, expect, it } from 'vitest';
import { expectCheck, runDoctorJson, setupInitializedHome } from '../helpers/doctor-support.ts';
import { markCheckoutPresent, seedConfig, seedState } from '../helpers/ref-fixtures.ts';
import { validFinalProposal, withResetExitCode, withTempHome } from '../helpers/add-support.ts';
import type { Fixture } from '../helpers/ref-overlap-support.ts';
import type { RefsHome } from '@kaisers-io/refs-core';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { pathExists } from '../helpers/remove-fixture.ts';
import { writePendingProposal } from '../../src/commands/add-dry-run.ts';

// `refs add` refuses a ref whose checkout would lie inside another's, or around it, and
// `refs doctor` reports the pairs that exist all the same.

/** Which mode a dry-run cloned with: not known here. */
const NO_CLONE_MODE = undefined;

const conflictNaming = (text: string): object => ({
  error: { code: 'conflict', message: expect.stringContaining(text) },
  ok: false,
});

describe('refs add: a ref overlapping a configured one', () => {
  it.each([
    ['the new ref lies inside', OUTER, INNER],
    ['the new ref lies around', INNER, OUTER],
  ])('is refused before anything is cloned when %s', async (_case, existing, added) => {
    expect.hasAssertions();
    await withSetup([existing], async (fixture) => {
      const before = await treeOf(fixture.home.sourcesDir);

      const envelope = await refs(fixture, 'add', `https://${added}`, '--dry-run');

      expect(envelope).toMatchObject(conflictNaming(`configured ref '${existing}'`));
      expect(process.exitCode).toBe(EXIT.CONFLICT);
      await expect(treeOf(fixture.home.sourcesDir)).resolves.toStrictEqual(before);
    });
  });
});

describe('refs add: a ref inside a checkout that is not configured', () => {
  it('names the surrounding checkout', async () => {
    expect.hasAssertions();
    await withSetup([], async (fixture) => {
      await markCheckoutPresent(pathOf(fixture.home, OUTER));

      const envelope = await refs(fixture, 'add', `https://${INNER}`, '--dry-run');

      expect(envelope).toMatchObject(conflictNaming(`checkout of '${OUTER}'`));
    });
  });
});

const COMMIT_ARGS =
  '-c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m init';

/** A managed checkout git itself accepts, for the finalize step's `rev-parse`. */
const makeRealCheckout = async ({ ctx, home }: Fixture, key: string): Promise<void> => {
  const cwd = pathOf(home, key);
  await mkdir(cwd, { recursive: true });
  await ctx.runner.run('git', ['init', '-q', '-b', 'main'], { cwd });
  await ctx.runner.run('git', COMMIT_ARGS.split(' '), { cwd });
  await markCheckoutPresent(cwd, { hooksDir: home.hooksDir, url: `https://${key}` });
};

describe('refs add --proposal: a ref overlapping one configured since the dry-run', () => {
  it('is refused, and the config keeps only the other ref', async () => {
    expect.hasAssertions();
    await withSetup([INNER], async (fixture) => {
      await makeRealCheckout(fixture, OUTER);
      const proposal = JSON.stringify(validFinalProposal(OUTER));
      fixture.ctx.readStdin = () => Promise.resolve(proposal);

      const envelope = await refs(fixture, 'add', '--proposal', '-');

      expect(envelope).toMatchObject(conflictNaming(`configured ref '${INNER}'`));
      const config = await readConfig(fixture.home);
      expect(Object.keys(config.refs)).toStrictEqual([INNER]);
    });
  });
});

describe('refs doctor: checkouts inside one another', () => {
  it.each([
    ['two configured refs', [OUTER, INNER], `${INNER}: checked out inside ${OUTER}`],
    ['an orphan inside a configured ref', [OUTER], `${INNER}: orphan — remove with: rm -rf -- `],
  ])('reports %s', async (_case, configured, detailContains) => {
    expect.hasAssertions();
    await withResetExitCode(() =>
      withTempHome(async (homeDir) => {
        const { ctx, home, stdout } = await setupInitializedHome(homeDir);
        await seedConfig(home, Object.fromEntries(configured.map((key) => [key, entryFor(key)])));
        await seedState(home, { [INNER]: { last_fetched_at: new Date().toISOString() } });
        await markCheckoutPresent(pathOf(home, OUTER));
        await markCheckoutPresent(pathOf(home, INNER));

        const envelope = await runDoctorJson(ctx, stdout);

        expectCheck(envelope, 'orphans', { detailContains, status: 'warn' });
      }),
    );
  });
});

/** `refs doctor` on a home with an unconfigured checkout at `orphan` and `INNER` configured. */
const orphanDetail = async (orphan: string, prepare: (home: RefsHome) => Promise<void>) => {
  let detail = '';
  await withResetExitCode(() =>
    withTempHome(async (homeDir) => {
      const { ctx, home, stdout } = await setupInitializedHome(homeDir);
      await seedConfig(home, { [INNER]: entryFor(INNER) });
      await markCheckoutPresent(pathOf(home, orphan));
      await prepare(home);
      const envelope = await runDoctorJson(ctx, stdout);
      detail = envelope.data.checks.find(({ name }) => name === 'orphans')?.detail ?? '';
    }),
  );
  return detail;
};

describe('refs doctor: an orphan with a configured ref inside', () => {
  it('names the ref and offers no command that would delete it', async () => {
    expect.hasAssertions();

    const detail = await orphanDetail(OUTER, (home) => markCheckoutPresent(pathOf(home, INNER)));

    expect(detail).toContain(`${OUTER}: orphan, but it holds the checkout of ${INNER}`);
    expect(detail).not.toContain('rm -rf');
  });

  it('offers the command when that ref has no checkout there', async () => {
    expect.hasAssertions();

    const detail = await orphanDetail(OUTER, () => Promise.resolve());

    expect(detail).toContain(`${OUTER}: orphan — remove with: rm -rf`);
  });

  // The same directory as `OUTER` where case is ignored, and an unrelated one where it is not.
  it('goes by the directory and not by how the key is spelled', async () => {
    expect.hasAssertions();
    const respelled = OUTER.replace('build', 'Build');
    let deletes = false;

    const detail = await orphanDetail(respelled, async (home) => {
      await markCheckoutPresent(pathOf(home, INNER));
      deletes = await pathExists(join(pathOf(home, respelled), 'soong'));
    });

    expect(detail.includes('rm -rf')).toBe(!deletes);
  });
});

describe('refs add: a ref inside a configured one spelled in another case', () => {
  it('reports the collision, not a checkout that is not configured', async () => {
    expect.hasAssertions();
    await withSetup([OUTER], async (fixture) => {
      const envelope = await refs(
        fixture,
        'add',
        `https://${INNER.replace('build', 'Build')}`,
        '--dry-run',
      );

      expect(envelope).toMatchObject(conflictNaming('collides case-insensitively'));
    });
  });
});

describe('refs add: a ref around a pending one', () => {
  it('names the pending ref instead of failing in git', async () => {
    expect.hasAssertions();
    await withSetup([], async (fixture) => {
      await seedState(fixture.home, { [INNER]: { pending_proposal_at: new Date().toISOString() } });
      await markCheckoutPresent(pathOf(fixture.home, INNER));

      const envelope = await refs(fixture, 'add', `https://${OUTER}`, '--dry-run');

      expect(envelope).toMatchObject(conflictNaming(`checkout of '${INNER}'`));
    });
  });

  it('does not record a proposal once an overlapping ref is configured', async () => {
    expect.hasAssertions();
    await withSetup([INNER], async ({ home }) => {
      const recording = writePendingProposal(home, zRefKey.parse(OUTER), NO_CLONE_MODE);

      await expect(recording).rejects.toThrow(`configured ref '${INNER}'`);
    });
  });
});
