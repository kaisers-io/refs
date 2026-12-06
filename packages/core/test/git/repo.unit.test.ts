import { cloneRepo, detectDefaultBranch, syncRef } from '../../src/git/repo.ts';
import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { FakeRunner } from '../../src/proc/fake-runner.ts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Scripted-runner unit suite for `syncRef()` branches the real-git integration suite
// (`repo.test.ts`) can't easily force — a healthy local fixture repo never makes
// `git remote set-head origin --auto` fail, so this covers that branch with a `FakeRunner`
// Instead. `syncRef`'s managed-checkout guard does a real fs check (`isGitCheckout`), so the
// Scripted checkout still needs a real `.git` directory on disk.

const CLEAN_SHA = 'aaaaaaa';
const NEW_SHA = 'bbbbbbb';
const ONE_CALL = 1;
// What the scripted `core.hooksPath` answers with, and therefore what `syncRef` must be told
// this home's hooks directory is — the guard compares the two for equality.
const MANAGED_HOOKS_MARKER = '/managed/hooks';

const makeManagedCheckoutDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-unit-checkout-'));
  await mkdir(join(dir, '.git'));
  return dir;
};

// Scripts a full clean-sync sequence (managed checkout, no rename, nothing dirty) EXCEPT
// `git remote set-head origin --auto` fails — the branch under test in the first case below.
const scriptCleanSyncWithFailedSetHead = (runner: FakeRunner): void => {
  runner.expect('git config --local --get core.hooksPath', { stdout: '/managed/hooks\n' });
  runner.expect('git rev-parse HEAD', { stdout: `${CLEAN_SHA}\n` });
  runner.expect('git fetch', {});
  runner.expect('git remote set-head origin --auto', {
    exitCode: 1,
    stderr: 'fatal: could not refresh origin/HEAD\n',
  });
  runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
    stdout: 'refs/remotes/origin/main\n',
  });
  runner.expect('git status --porcelain', { stdout: '' });
  runner.expect('git checkout -B main refs/remotes/origin/main^{commit}', {});
  runner.expect('git reset --hard refs/remotes/origin/main^{commit}', {});
  runner.expect('git rev-parse HEAD', { stdout: `${CLEAN_SHA}\n` });
};

describe('syncRef() set-head refresh failure', () => {
  it('does not throw when `git remote set-head --auto` fails, and surfaces a warning instead', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    scriptCleanSyncWithFailedSetHead(runner);

    const result = await syncRef(runner, {
      defaultBranch: 'main',
      dir,
      hooksDir: MANAGED_HOOKS_MARKER,
    });

    expect(result.status).toBe('fresh');
    expect(result.branchRenamedTo).toBeUndefined();
    expect(result.warning).toMatch(/could not refresh origin\/HEAD/u);
    expect(result.warning).toMatch(/fatal: could not refresh origin\/HEAD/u);
  });

  it('rejects an unmanaged checkout (no core.hooksPath set) before running any destructive command', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    runner.expect('git config --local --get core.hooksPath', { exitCode: 1, stderr: 'not set\n' });

    await expect(
      syncRef(runner, { defaultBranch: 'main', dir, hooksDir: MANAGED_HOOKS_MARKER }),
    ).rejects.toThrow(/not a refs-managed checkout/u);
    expect(runner.calls).toHaveLength(ONE_CALL);
  });
});

// Coverage gap: `resolveSyncBranch` re-detects the default branch every sync (`origin/HEAD` refresh
// + `symbolic-ref`) and reports a rename via `branchRenamedTo` when it no longer matches the
// PREVIOUSLY-configured `opts.defaultBranch` — the real-git integration suite never forces a
// rename (its fixture repo's default branch never moves mid-test), so this scripts one instead: a
// checkout configured for `master` whose remote's default branch has since moved to `main`.
const scriptRenamedDefaultBranch = (runner: FakeRunner): void => {
  runner.expect('git config --local --get core.hooksPath', { stdout: '/managed/hooks\n' });
  runner.expect('git rev-parse HEAD', { stdout: `${CLEAN_SHA}\n` });
  runner.expect('git fetch', {});
  runner.expect('git remote set-head origin --auto', {});
  runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
    stdout: 'refs/remotes/origin/main\n',
  });
  runner.expect('git status --porcelain', { stdout: '' });
  runner.expect('git checkout -B main refs/remotes/origin/main^{commit}', {});
  runner.expect('git reset --hard refs/remotes/origin/main^{commit}', {});
  runner.expect('git rev-parse HEAD', { stdout: `${NEW_SHA}\n` });
};

describe('syncRef() default-branch rename detection', () => {
  it('reports branchRenamedTo when the remote default branch no longer matches the configured one', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    scriptRenamedDefaultBranch(runner);

    const result = await syncRef(runner, {
      defaultBranch: 'master',
      dir,
      hooksDir: MANAGED_HOOKS_MARKER,
    });

    expect(result.branchRenamedTo).toBe('main');
    expect(result.status).toBe('updated');
    expect(result.warning).toBeUndefined();
  });
});

// The dirty-checkout cleanup pair `syncRef` runs before `checkout -B` (see `dirtyCleanupSteps` in
// `git/repo.ts`) — factored out purely to keep `scriptDirtySyncWithFailedSetHead` below under the
// repo's max-statements cap.
const scriptDirtyCleanup = (runner: FakeRunner): void => {
  runner.expect('git reset --hard HEAD', {});
  runner.expect('git clean -fd', {});
};

// Coverage gap: `buildSyncResult` merges a restore warning (dirty checkout) with a set-head-refresh
// warning (`setHeadWarning`) rather than one replacing the other — the real-git suite and the
// set-head-only unit test above each force only ONE of the two conditions, so neither exercises the
// branch where both fire in the SAME sync.
const scriptDirtySyncWithFailedSetHead = (runner: FakeRunner): void => {
  runner.expect('git config --local --get core.hooksPath', { stdout: '/managed/hooks\n' });
  runner.expect('git rev-parse HEAD', { stdout: `${CLEAN_SHA}\n` });
  runner.expect('git fetch', {});
  runner.expect('git remote set-head origin --auto', {
    exitCode: 1,
    stderr: 'fatal: could not refresh origin/HEAD\n',
  });
  runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
    stdout: 'refs/remotes/origin/main\n',
  });
  runner.expect('git status --porcelain', { stdout: ' M dirty-file.txt\n' });
  scriptDirtyCleanup(runner);
  runner.expect('git checkout -B main refs/remotes/origin/main^{commit}', {});
  runner.expect('git reset --hard refs/remotes/origin/main^{commit}', {});
  runner.expect('git rev-parse HEAD', { stdout: `${NEW_SHA}\n` });
};

describe('syncRef() combined dirty-checkout + set-head-refresh-failure warning', () => {
  it('merges the restore warning and the set-head-refresh warning into one `warning` string', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    scriptDirtySyncWithFailedSetHead(runner);

    const result = await syncRef(runner, {
      defaultBranch: 'main',
      dir,
      hooksDir: MANAGED_HOOKS_MARKER,
    });

    expect(result.status).toBe('restored');
    expect(result.warning).toMatch(/read-only/u);
    expect(result.warning).toMatch(/could not refresh origin\/HEAD/u);
  });
});

// `detectDefaultBranch`'s refresh-and-retry: a stale/absent `origin/HEAD` triggers one
// `git remote set-head origin --auto` refresh and one retry; a branch that stays undetectable
// after that must fail with the actionable checkout-path message, never hand back garbage.
describe('default-branch detection retry', () => {
  it('refreshes origin/HEAD and retries once when the first read fails', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
      exitCode: 1,
      stderr: 'fatal: ref refs/remotes/origin/HEAD is not a symbolic ref\n',
    });
    runner.expect('git remote set-head origin --auto', {});
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
      stdout: 'refs/remotes/origin/main\n',
    });
    await expect(detectDefaultBranch(runner, dir)).resolves.toBe('main');
  });

  it('throws the actionable error when the branch stays undetectable after the refresh', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', { exitCode: 1 });
    runner.expect('git remote set-head origin --auto', {});
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', { exitCode: 1 });
    await expect(detectDefaultBranch(runner, dir)).rejects.toThrow(
      /could not detect the default branch/u,
    );
  });

  it('treats a target outside refs/remotes/origin/ as undetected', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', { stdout: 'refs/heads/main\n' });
    runner.expect('git remote set-head origin --auto', {});
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', { stdout: 'refs/tags/main\n' });
    await expect(detectDefaultBranch(runner, dir)).rejects.toThrow(
      /could not detect the default branch/u,
    );
  });

  it('refuses a detected name git will not accept as a branch', async () => {
    expect.hasAssertions();
    const dir = await makeManagedCheckoutDir();
    const runner = new FakeRunner();
    runner.expect('git symbolic-ref refs/remotes/origin/HEAD', {
      stdout: 'refs/remotes/origin/-x\n',
    });
    await expect(detectDefaultBranch(runner, dir)).rejects.toThrow(/will not accept: "-x"/u);
  });
});

// `--` before the url is a security property, not formatting. Without it git honours a url shaped
// like `--upload-pack=<cmd>` and executes that command. `canonicalizeGitUrl` refuses such urls
// wherever one is first accepted, but `sync` re-reads the url from config, which validates it as a
// non-empty string and nothing else — so the separator is what carries the guarantee at the call.
//
// Asserted against the argument list rather than through a real clone, because a real clone
// succeeds with or without the separator: an integration test would never notice its removal.
describe('cloneRepo argument hygiene', () => {
  const HOSTILE_URL = '--upload-pack=touch /tmp/pwned';

  const cloneWith = async (mode: 'blobless' | 'full'): Promise<readonly string[]> => {
    const runner = new FakeRunner();
    runner.expect('git clone', {});
    runner.expect('git config core.hooksPath', {});
    await cloneRepo(runner, {
      cloneUrl: HOSTILE_URL,
      dest: '/tmp/refs-unit-dest',
      hooksDir: '/tmp/refs-unit-hooks',
      mode,
    });
    return runner.calls[0]?.args ?? [];
  };

  it('puts `--` before the url so a flag-shaped url cannot be read as an option', async () => {
    expect.hasAssertions();
    await expect(cloneWith('full')).resolves.toStrictEqual([
      'clone',
      '-q',
      '--template=',
      '-c',
      'core.hooksPath=/tmp/refs-unit-hooks',
      '--',
      HOSTILE_URL,
      '/tmp/refs-unit-dest',
    ]);
  });

  it('keeps the filter ahead of `--`, where git still reads it as an option', async () => {
    expect.hasAssertions();
    await expect(cloneWith('blobless')).resolves.toStrictEqual([
      'clone',
      '-q',
      '--template=',
      '-c',
      'core.hooksPath=/tmp/refs-unit-hooks',
      '--filter=blob:none',
      '--',
      HOSTILE_URL,
      '/tmp/refs-unit-dest',
    ]);
  });
});
