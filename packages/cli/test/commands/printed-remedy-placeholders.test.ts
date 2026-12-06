import { describe, expect, it } from 'vitest';
import type { RunResult } from '@kaisers-io/refs-core';
import { SpawnRunner } from '@kaisers-io/refs-core';
import { cliBundle } from '../helpers/printed-command.ts';
import { join } from 'node:path';
import { shellQuote } from '../../src/shell-quote.ts';
import { withTempHome } from '../helpers/add-support.ts';
import { writeFile } from 'node:fs/promises';

// Remedies that once ended in a command with a `<source>`, `<ref>`, `<format>` or `<file>`
// placeholder in it. A shell reads `<word>` as an input redirection, so a line like that does not
// run as printed — it fails on a missing file before refs ever starts. Where refs does not know
// the value, the remedy is now prose naming what to pass, plus a help call that does run as printed.

const SUCCESS = 0;
const PLACEHOLDER = /<[a-z|-]+>/u;
const HELP_CALL = /see: (?<command>refs [a-z]+ --help)/u;
const REF_KEY = 'example.com/o/r';
// A ref recorded without a tag_format, which `refs tag` refuses before it looks for a checkout.
const FORMATLESS_REF = `
[refs."${REF_KEY}"]
url = "https://${REF_KEY}"
default_branch = "main"
description = "A ref."
[refs."${REF_KEY}".packages.pkg]
path = "."
description = "A package."
`;

const runRefs = async (home: string, line: string): Promise<RunResult> => {
  const bundle = await cliBundle();
  const command = line.replace(/^refs /u, `node ${shellQuote(bundle)} `);
  return new SpawnRunner().run('sh', ['-c', `REFS_HOME=${shellQuote(home)} ${command}`]);
};

type Remedy = { helpExit: number; help: string | undefined; printed: string };

/** Runs `line` against a fresh home (holding one formatless ref when `seeded`), then the help
 * call it printed. `helpExit` is SUCCESS when there was no help call to run. */
const remedyAndHelp = async (line: string, seeded: boolean): Promise<Remedy> => {
  let outcome: Remedy = { help: undefined, helpExit: SUCCESS, printed: '' };
  await withTempHome(async (home) => {
    await runRefs(home, 'refs init --json');
    await writeFile(join(home, 'config.toml'), seeded ? FORMATLESS_REF : '', { flag: 'a' });
    const result = await runRefs(home, line);
    const printed = `${result.stdout}${result.stderr}`;
    const help = HELP_CALL.exec(printed)?.groups?.['command'];
    const followed = help === undefined ? undefined : await runRefs(home, help);
    outcome = { help, helpExit: followed?.exitCode ?? SUCCESS, printed };
  });
  return outcome;
};

const EDIT_HELP = 'refs edit --help';

describe('a remedy the shipped CLI prints without a known value', () => {
  it.each([
    { help: 'refs add --help', label: 'an empty list', line: 'refs list', seeded: false },
    {
      help: EDIT_HELP,
      label: 'a package option outside the package modes',
      line: `refs edit ${REF_KEY} path x --path p`,
      seeded: true,
    },
    {
      help: EDIT_HELP,
      label: 'a ref without a tag format',
      line: `refs tag ${REF_KEY} 1.0.0`,
      seeded: true,
    },
    {
      help: EDIT_HELP,
      label: 'a package without a tag format',
      line: `refs tag ${REF_KEY} 1.0.0 --package pkg`,
      seeded: true,
    },
    {
      help: undefined,
      label: 'a url it cannot use',
      line: "refs resolve 'https://u:p@example.com/o/r'",
      seeded: false,
    },
  ])('names no placeholder, and help that runs, for $label', async ({ help, line, seeded }) => {
    expect.hasAssertions();
    const outcome = await remedyAndHelp(line, seeded);
    expect(outcome.printed).not.toMatch(PLACEHOLDER);
    expect(outcome.help).toBe(help);
    expect(outcome.helpExit).toBe(SUCCESS);
  });
});
