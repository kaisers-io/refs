import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { skillCheckOf, skillSource, writeSkillAt } from '../helpers/doctor-skill-support.ts';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { resolveInstalled } from '../../src/commands/resolve-installed.ts';
import { tmpdir } from 'node:os';
import { withTempHome } from '../helpers/add-support.ts';

// `doctor` reads a skill file out of the current project and `resolve --project` reads manifests
// out of its `node_modules`: both are content refs does not control. A FIFO there used to block the
// read until something wrote to it, and a device or an oversized file was read whole. Each now
// answers promptly with what it could not read, rather than waiting or reporting it as absent.

const PROMPT_MS = 5000;
const CURRENT = '0.5.1';
// The skill check's cap, 64 KiB.
const SKILL_MAX_BYTES = 65_536;

const projectSkillPath = (projectDir: string): string =>
  join(projectDir, '.agents', 'skills', 'refs', 'SKILL.md');

const mkfifo = async (path: string): Promise<void> => {
  await mkdir(join(path, '..'), { recursive: true });
  // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
  execFileSync('mkfifo', [path]);
};

describe.skipIf(process.platform === 'win32')('special files in an untrusted project', () => {
  it(
    'reports a FIFO project skill as unreadable instead of waiting on it',
    async () => {
      expect.hasAssertions();
      await withTempHome(async (homeDir) => {
        const projectDir = join(homeDir, 'project');
        await mkfifo(projectSkillPath(projectDir));
        const result = await skillCheckOf(homeDir, CURRENT, { cwd: projectDir });
        expect(result.status).toBe('warn');
        expect(result.detail).toContain('project ./.agents');
        expect(result.detail).toContain('could not be read');
      });
    },
    PROMPT_MS,
  );

  it(
    'reports a FIFO installed manifest as unverifiable instead of waiting on it',
    async () => {
      expect.hasAssertions();
      const project = await mkdtemp(join(tmpdir(), 'refs-installed-'));
      await mkfifo(join(project, 'node_modules', 'foo', 'package.json'));
      await expect(resolveInstalled(project, 'foo')).resolves.toMatchObject({
        reason: 'manifest_unreadable',
        status: 'unverifiable',
      });
    },
    PROMPT_MS,
  );
});

describe('a project skill that cannot be read', () => {
  it('is reported as unreadable, not parsed', async () => {
    expect.hasAssertions();
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, 'project');
      await mkdir(join(projectSkillPath(projectDir), '..'), { recursive: true });
      const source = `${skillSource(CURRENT)}${'x'.repeat(SKILL_MAX_BYTES)}`;
      await writeFile(projectSkillPath(projectDir), source, 'utf8');
      const result = await skillCheckOf(homeDir, CURRENT, { cwd: projectDir });
      expect(result.status).toBe('warn');
      expect(result.detail).toContain('could not be read');
    });
  });

  // A directory is not absence: with a current copy elsewhere, treating it as "not installed here"
  // left the check looking clean while the project's own copy was unusable.
  it('reports a directory in place of the project skill, even beside a valid install', async () => {
    expect.hasAssertions();
    await withTempHome(async (homeDir) => {
      const projectDir = join(homeDir, 'project');
      await writeSkillAt(homeDir, '.agents', skillSource(CURRENT));
      await mkdir(projectSkillPath(projectDir), { recursive: true });
      const result = await skillCheckOf(homeDir, CURRENT, { cwd: projectDir });
      expect(result.status).toBe('warn');
      expect(result.detail).toContain('project ./.agents');
      expect(result.detail).toContain('could not be read');
    });
  });
});
