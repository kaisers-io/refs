import {
  buildSshRefEntry,
  runDoctorJson,
  setupInitializedHome,
  withResetExitCode,
  withTempHome,
} from '../helpers/doctor-support.ts';
import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { seedConfig } from '../helpers/ref-fixtures.ts';

// Three documents list the checks `refs doctor` runs. A check added without them is one a person or
// an agent meets in the output and finds explained nowhere, which has happened twice.

const ROOT = resolve(import.meta.dirname, '../../../..');

/** The names a real run reports, in order, with an ssh ref so that no check is skipped. The probes
 * themselves fail here, which changes a check's status and not its name. */
const reportedChecks = async (): Promise<string[]> => {
  let names: string[] = [];
  await withResetExitCode(() =>
    withTempHome(async (homeDir) => {
      const { ctx, home, stdout } = await setupInitializedHome(homeDir);
      await seedConfig(home, { 'example.com/acme/alpha': buildSshRefEntry('example.com') });
      const envelope = await runDoctorJson(ctx, stdout);
      names = envelope.data.checks.map((check) => check.name);
    }),
  );
  return names;
};

/** The first run of backticked names after `marker`, up to `ssh-auth`, the last check. */
const listedAfter = (text: string, marker: string): string[] => {
  const from = text.slice(text.indexOf(marker) + marker.length);
  const list = from.slice(0, from.indexOf('`ssh-auth`') + '`ssh-auth`'.length);
  return [...list.matchAll(/`(?<name>[a-z-]+)`/gu)].map((match) => match.groups?.['name'] ?? '');
};

describe('refs doctor: the documented list of checks', () => {
  it.each([
    ['docs/commands.md', 'always in this order:'],
    ['skills/refs/COMMANDS.md', 'Checks always run in this order:'],
    ['skills/refs/MAINTAIN.md', '`status` one of `ok`, `warn`, `fail`:'],
  ])('is complete and in order in %s', async (path, marker) => {
    expect.hasAssertions();
    const text = await readFile(join(ROOT, path), 'utf8');

    expect(listedAfter(text, marker)).toStrictEqual(await reportedChecks());
  });
});
