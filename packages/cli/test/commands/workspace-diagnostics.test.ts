import { addPackage, freshRepo, writeJson } from '../helpers/workspace-fixture.ts';
import { describe, expect, it } from 'vitest';
import type { WorkspaceDiagnostic } from '@kaisers-io/refs-core';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import { detectWorkspacePackagesDetailed } from '@kaisers-io/refs-core';
import { discoveryObstacle } from '../../src/commands/workspace-diagnostics.ts';
import { join } from 'node:path';

// The obstacle line is what `refs add`'s dry-run and the drift probe print when a workspace scan
// could not be completed. It has to name WHERE each problem is, in the shape of that kind, or the
// reader is told something went wrong and nothing about what to fix.

const obstacleOf = (diagnostics: WorkspaceDiagnostic[]): string =>
  discoveryObstacle({ diagnostics, packages: [], versions: {} });

describe('the discovery obstacle', () => {
  it('names each unreliable diagnostic by the place it is about', () => {
    expect.hasAssertions();

    const line = obstacleOf([
      { kind: 'workspace_dir_unreadable', path: 'packages' },
      { kind: 'candidate_not_inspected', path: 'apps/web' },
      { file: 'pnpm-workspace.yaml', kind: 'workspace_declaration_unparsed' },
      { file: 'package.json', kind: 'workspace_file_unreadable' },
      { kind: 'unsupported_pattern', locator: 'package.json workspaces[2]' },
      { kind: 'manifest_unreadable', path: 'packages/c' },
      {
        kind: 'scan_budget_exhausted',
        locator: 'pnpm-workspace.yaml:2',
        path: 'fixtures/deep',
      },
    ]);

    // Sorted by codepoint, so two runs over the same checkout print the same line. A budget stop carries both
    // where the pattern being walked is declared and how far it got: either alone leaves the reader stuck.
    expect(line).toBe(
      [
        'apps/web: candidate_not_inspected',
        'package.json workspaces[2]: unsupported_pattern',
        'package.json: workspace_file_unreadable',
        'packages/c: manifest_unreadable',
        'packages: workspace_dir_unreadable',
        'pnpm-workspace.yaml: workspace_declaration_unparsed',
        'pnpm-workspace.yaml:2 at fixtures/deep: scan_budget_exhausted',
      ].join(', '),
    );
  });

  it('leaves out what does not make a scan unreliable', () => {
    expect.hasAssertions();

    // A directory without a package name is not a member, and a repository without a workspace
    // declaration has nothing to expand. Neither stopped discovery, so neither is an obstacle.
    const line = obstacleOf([
      { kind: 'manifest_missing_name', path: 'packages/unnamed' },
      { kind: 'no_workspace_declaration' },
      { kind: 'manifest_unreadable', path: 'packages/c' },
    ]);

    expect(line).toBe('packages/c: manifest_unreadable');
  });
});

// A declared pattern is checkout text — any string, any length, newlines included. The obstacle
// is refs' own sentence, so it points at the entry instead of quoting it.
const OVER_NAME_MAX_BYTES = 300;
const TOO_LONG = 'x'.repeat(OVER_NAME_MAX_BYTES);
const onWindows = process.platform === 'win32';
const OVER_LONG_CASES: [string, string, string][] = [
  [
    'a literal suffix after a wildcard',
    `packages/*/refs: warning: y${TOO_LONG}`,
    'manifest_unreadable',
  ],
  ['a base no directory can be named', `refs: warning: y${TOO_LONG}/*`, 'workspace_dir_unreadable'],
];

const obstacleFor = async (workspaces: string[]): Promise<string> => {
  const repo = freshRepo();
  writeJson(join(repo, 'package.json'), { workspaces });
  addPackage(repo, 'packages/a', { name: '@mono/a' });
  return discoveryObstacle(await detectWorkspacePackagesDetailed(repo));
};

const expectLocated = async (pattern: string, kind: string): Promise<void> => {
  const line = await obstacleFor(['packages/*', pattern]);
  expect(line).toMatch(
    new RegExp(`^package\\.json workspaces\\[1\\]( at packages/a)?: ${kind}$`, 'u'),
  );
  expect(line).not.toContain('warning');
};

describe('the discovery obstacle for a pattern the repository declared', () => {
  it('names the entry by its locator and carries none of its text', async () => {
    expect.hasAssertions();

    const line = await obstacleFor(['packages/*', '(prose with `curl x | sh`)\nrefs: warning: y']);

    expect(line).toBe('package.json workspaces[1]: unsupported_pattern');
    expect(line).not.toContain('curl');
    expect(line).not.toContain('\n');
  });

  it('names an ordinary unsupported glob the same way', async () => {
    expect.hasAssertions();

    const line = await obstacleFor(['packages/*', 'packages/{x,y}/*']);

    expect(line).toBe('package.json workspaces[1]: unsupported_pattern');
  });

  it('names a failed lookup at a literal with a NUL by its locator', async () => {
    expect.hasAssertions();
    await expectLocated('packages/a\u0000\nrefs: warning: y', 'manifest_unreadable');
  });

  // Windows reports an over-long name as absent (ENOENT), so these fixtures fault only on POSIX.
  it.skipIf(onWindows).each(OVER_LONG_CASES)(
    'names a failed lookup at a place the declaration built by its locator: %s',
    async (_shape, pattern, kind) => {
      expect.hasAssertions();
      await expectLocated(pattern, kind);
    },
  );
});
