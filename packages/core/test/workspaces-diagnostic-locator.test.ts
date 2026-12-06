import { addPackage, freshRepo, writeJson } from './helpers/workspace-fixture.ts';
import { describe, expect, it } from 'vitest';
import { detectWorkspacePackagesDetailed } from '../src/workspaces.ts';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

// A declared pattern is checkout text: any string, of any length, in a file somebody else wrote.
// A diagnostic about it therefore names WHERE it is declared, not what it says. In package.json
// that is the entry's position in the repository's own list, counting entries the scanner skips;
// in pnpm-workspace.yaml it is the source line.

const PROSE = '(prose with `curl x | sh`)\nrefs: warning: y';

describe('a diagnostic about a declared pattern', () => {
  it('names the package.json entry by its index and carries none of its text', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeJson(join(repo, 'package.json'), { workspaces: ['packages/*', PROSE] });
    addPackage(repo, 'packages/a', { name: '@mono/a' });

    const scan = await detectWorkspacePackagesDetailed(repo);

    expect(scan.packages).toStrictEqual([{ name: '@mono/a', path: 'packages/a' }]);
    expect(scan.diagnostics).toStrictEqual([
      { kind: 'unsupported_pattern', locator: 'package.json workspaces[1]' },
    ]);
  });

  it('indexes the object form by its packages list, counting entries that are not strings', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeJson(join(repo, 'package.json'), {
      workspaces: { packages: [false, '!packages/x', 'packages/*', 'packages/{x,y}/*'] },
    });

    const scan = await detectWorkspacePackagesDetailed(repo);

    expect(scan.diagnostics).toStrictEqual([
      { kind: 'unsupported_pattern', locator: 'package.json workspaces.packages[3]' },
    ]);
  });
});

/** The diagnostics a pnpm declaration of these lines produces. */
const pnpmDiagnostics = async (lines: string[]): Promise<unknown[]> => {
  const repo = freshRepo();
  // eslint-disable-next-line node/no-sync -- test fixture setup, sync is fine
  writeFileSync(join(repo, 'pnpm-workspace.yaml'), lines.join('\n'));
  const scan = await detectWorkspacePackagesDetailed(repo);
  return scan.diagnostics;
};

// pnpm-workspace.yaml is read by a line parser, which cannot know YAML's own list index: a block
// scalar or a nested sequence would throw a count off. The source line it read is exact.
describe('a diagnostic about a pattern in pnpm-workspace.yaml', () => {
  it('names the 1-based source line, past comments, blanks and negations', async () => {
    expect.hasAssertions();
    const diagnostics = await pnpmDiagnostics([
      'packages:',
      '  # members',
      "  - 'packages/*'",
      '  - "!packages/skip"',
      '',
      '  - "packages/{x,y}/*"',
      'catalog:',
      '  - "other/{a,b}"',
    ]);
    expect(diagnostics).toStrictEqual([
      { kind: 'unsupported_pattern', locator: 'pnpm-workspace.yaml:6' },
    ]);
  });

  it('names the line after items the reader skipped', async () => {
    expect.hasAssertions();
    const diagnostics = await pnpmDiagnostics([
      'packages:',
      '  - ""',
      '  -',
      "  - 'packages/*'",
      '  - "packages/{x,y}/*"',
    ]);
    expect(diagnostics).toStrictEqual([
      { kind: 'unsupported_pattern', locator: 'pnpm-workspace.yaml:5' },
    ]);
  });

  it('names the line of a continuation that a list count would misnumber', async () => {
    expect.hasAssertions();
    // YAML reads one folded item here; counting `-` lines would call the second one item 1.
    const diagnostics = await pnpmDiagnostics(['packages:', '  - >-', '    - packages/{x,y}']);
    expect(diagnostics).toStrictEqual([
      { kind: 'unsupported_pattern', locator: 'pnpm-workspace.yaml:3' },
    ]);
  });
});

const PAST_MAX_DEPTH = 34;

describe('a recursive pattern that runs out of budget', () => {
  it('names the declaration it was walking by its locator', async () => {
    expect.hasAssertions();
    const repo = freshRepo();
    writeJson(join(repo, 'package.json'), { workspaces: ['packages/*', 'packages/**'] });
    // Deeper than the walk may go, so it stops with a subtree left over.
    const deep = Array.from({ length: PAST_MAX_DEPTH }, () => 'd').join('/');
    addPackage(repo, `packages/${deep}`, { name: 'deep' });

    const scan = await detectWorkspacePackagesDetailed(repo);

    expect(
      scan.diagnostics.filter((diagnostic) => diagnostic.kind === 'scan_budget_exhausted'),
    ).toMatchObject([{ locator: 'package.json workspaces[1]' }]);
  });
});
