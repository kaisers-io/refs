import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

describe('createFixtureRepo', () => {
  it('creates a commit and lightweight tag even when global signing is mandatory', async () => {
    expect.hasAssertions();
    const dir = await mkdtemp(join(tmpdir(), 'refs-signing-'));
    const config = join(dir, 'gitconfig');
    await writeFile(
      config,
      '[commit]\n gpgSign = true\n[tag]\n gpgSign = true\n[gpg]\n program = refs-missing-signer\n',
    );
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    try {
      // The fixture runner captures its environment when the module loads.
      const { createFixtureRepo } = await import('./fixture-repo.ts');
      const fixture = await createFixtureRepo({ tags: ['v1.0.0'] });
      await expect(
        promisify(execFile)('git', ['cat-file', '-t', 'refs/tags/v1.0.0'], { cwd: fixture.dir }),
      ).resolves.toMatchObject({ stdout: 'commit\n' });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
