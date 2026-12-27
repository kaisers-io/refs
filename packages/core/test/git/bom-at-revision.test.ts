import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { SLOW_IO_TIMEOUT_MS } from '../helpers/timeouts.ts';
import { SpawnRunner } from '../../src/proc/runner.ts';
import { join } from 'node:path';
import { packagesBefore } from '../../src/git/arrivals.ts';
import { tmpdir } from 'node:os';

// The two readers that take a manifest from a revision instead of from disk, through real git.

const BOM = '\uFEFF';
const runner = new SpawnRunner();

const git = async (cwd: string, ...args: string[]): Promise<string> => {
  const { stdout } = await runner.run('git', args, { cwd });
  return stdout.trim();
};

type Marks = { member: string; root: string };

/** Commits a workspace whose one member has `name`, each manifest behind its prefix. The root changes
 * as well, because only then is its declaration read at both revisions. */
const commitMember = async (dir: string, name: string, marks: Marks): Promise<string> => {
  const root = JSON.stringify({ description: name, name: 'root', workspaces: ['packages/*'] });
  await mkdir(join(dir, 'packages', 'a'), { recursive: true });
  await writeFile(join(dir, 'package.json'), `${marks.root}${root}`);
  await writeFile(
    join(dir, 'packages', 'a', 'package.json'),
    `${marks.member}${JSON.stringify({ name })}`,
  );
  await git(dir, 'add', '-A');
  await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', name);
  return git(dir, 'rev-parse', 'HEAD');
};

// The range also drops the mark: a declaration refs cannot read at either end compares as unchanged,
// so only a difference shows that it was read.
describe('a manifest with a byte order mark at an earlier revision', () => {
  it.each([
    ['in the member manifest', { member: BOM, root: '' }],
    ['in the root manifest', { member: '', root: BOM }],
  ])(
    'is read %s',
    async (_where, marks) => {
      expect.hasAssertions();
      const dir = await mkdtemp(join(tmpdir(), 'refs-bom-rev-'));
      await git(dir, 'init', '-q', '.');
      const from = await commitMember(dir, 'first', marks);
      const to = await commitMember(dir, 'next', { member: '', root: '' });

      await expect(packagesBefore(runner, { dir, from, to })).resolves.toMatchObject({
        changedDirs: ['packages/a'],
        namesBefore: ['root', 'first'],
      });
    },
    SLOW_IO_TIMEOUT_MS,
  );
});
