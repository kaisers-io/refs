import { SpawnRunner, resolveHome } from '@kaisers-io/refs-core';
import { describe, expect, it } from 'vitest';
import { seedConfig, seedState } from '../helpers/ref-fixtures.ts';
// eslint-disable-next-line no-duplicate-imports -- consistent-type-specifier-style requires a separate top-level `import type`
import type { RunResult } from '@kaisers-io/refs-core';
import { cliBundle } from '../helpers/printed-command.ts';
import { shellQuote } from '../../src/shell-quote.ts';
import { withTempHome } from '../helpers/add-support.ts';

// The message `refs resolve` gives when two refs register the same package name.
//
// It used to end in `refs resolve <name> --ref <ref>` with `<ref>` left as a literal placeholder —
// which a shell reads as an input redirection, so the line as printed is a parse error and runs
// nothing. Then it named a real ref, but put the name first and unguarded: a name beginning with
// `-` — permitted, it comes from a tracked repository's own manifest — was read as an option and
// the printed line exited with `unknown option`. So these run the shipped CLI and then run the
// line it printed, verbatim, through a real shell.

const ALPHA = 'github.com/acme/alpha';
const BETA = 'github.com/acme/beta';
const SUCCESS = 0;
const MARKER = 'pick one with: ';

const entryFor = (url: string, name: string): Record<string, unknown> => ({
  default_branch: 'main',
  description: 'A ref.',
  packages: { [name]: { description: 'The shared package.', path: 'packages/shared' } },
  url,
});

/** Runs `line` with `refs` pointed at the built bundle and `REFS_HOME` at `homeDir`. */
const runRefs = async (homeDir: string, line: string): Promise<RunResult> => {
  const bundle = await cliBundle();
  const command = line.replace(/^refs /u, `node ${shellQuote(bundle)} `);
  return new SpawnRunner().run('sh', ['-c', `REFS_HOME=${shellQuote(homeDir)} ${command}`]);
};

/** Seeds two refs registering `name`, resolves it, and returns the error message refs printed. */
const collisionMessage = async (homeDir: string, name: string): Promise<string> => {
  const home = resolveHome({ REFS_HOME: homeDir });
  await seedConfig(home, {
    [ALPHA]: entryFor(`https://${ALPHA}`, name),
    [BETA]: entryFor(`https://${BETA}`, name),
  });
  await seedState(home, {});
  const failed = await runRefs(homeDir, `refs resolve --json -- ${shellQuote(name)}`);
  return (JSON.parse(failed.stdout.trim()) as { error: { message: string } }).error.message;
};

/** Resolves `name` against a home where two refs register it, then runs the remedy refs printed.
 * Both run as child processes, so there is no in-process exit code to reset. */
const collideAndFollow = async (
  name: string,
): Promise<{ followed: RunResult; message: string }> => {
  let outcome: { followed: RunResult; message: string } | undefined;
  await withTempHome(async (homeDir) => {
    const message = await collisionMessage(homeDir, name);
    // Verbatim. The line carries its own `--json`, ahead of any `--`, so nothing is appended.
    const printed = message.slice(message.indexOf(MARKER) + MARKER.length);
    outcome = { followed: await runRefs(homeDir, printed), message };
  });
  if (outcome === undefined) {
    throw new Error('the collision never ran');
  }
  return outcome;
};

describe('refs resolve: a package name two refs register', () => {
  it.each(['@acme/shared', '-dashpkg'])(
    'prints a remedy for %s that runs as printed',
    async (name) => {
      expect.hasAssertions();
      const { followed, message } = await collideAndFollow(name);
      expect(message).toContain(`registered by more than one ref: ${ALPHA}, ${BETA}`);
      expect(message).not.toContain('<ref>');
      expect(followed.exitCode).toBe(SUCCESS);
      expect(JSON.parse(followed.stdout.trim())).toMatchObject({
        data: { key: ALPHA, package: { name } },
        ok: true,
      });
    },
  );
});
