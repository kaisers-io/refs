// Tests for scripts/skill-audit.mjs against a stand-in `uvx` that prints what the real scanner
// printed in CI. Run: node --test scripts/skill-audit.test.mjs
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';

const EXECUTABLE = 0o755;
const NOT_SCANNED = 75;
const OTHER_CODE = 2;

const LIMIT = `● Scanning skills ● [X007 info]: Daily usage limit reached for the public
version of Agent-Scan. Unlock higher limits and enterprise features by
contacting us at https://evo.ai.snyk.io/#contact-us. no mcp servers or skills
found
`;
const summary = (reasons) => `CI (--ci): exiting with code 1 (${reasons}).\n`;

const run = async (path) => {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'skill-audit.mjs')], {
    env: { ...process.env, PATH: path },
  });
  const closed = once(child, 'close');
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [status] = await closed;
  return { status, stderr, stdout };
};

const audit = async ({ code, stderr = '', stdout = '' }) => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-skill-audit-test-'));
  try {
    const source = `#!/usr/bin/env node
process.stdout.write(${JSON.stringify(stdout)});
process.stderr.write(${JSON.stringify(stderr)});
process.exitCode = ${code};
`;
    await writeFile(join(dir, 'uvx'), source);
    await chmod(join(dir, 'uvx'), EXECUTABLE);
    return await run(`${dir}${delimiter}${process.env.PATH}`);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

test('a clean scan exits 0', async () => {
  const { status } = await audit({ code: 0, stdout: 'no issues\n' });
  assert.equal(status, 0);
});

test('a used-up daily limit exits 75, says so, and shows the output', async () => {
  const result = await audit({
    code: 1,
    stderr: summary('runtime failure codes: X007'),
    stdout: LIMIT,
  });
  assert.equal(result.status, NOT_SCANNED);
  assert.match(result.stderr, /NOT SCANNED/u);
  assert.equal(result.stdout, LIMIT);
});

for (const [what, stdout, reasons] of [
  ['a finding', '', 'risks found'],
  ['a finding beside the limit', LIMIT, 'risks found; runtime failure codes: X007'],
  ['another failure beside the limit', LIMIT, 'runtime failure codes: X001, X007'],
  [
    'a rejected token, which has the same code as the limit,',
    '● [X007 info]: Unauthorized. Please check your SNYK_TOKEN\nenvironment variable or your push key.\n',
    'runtime failure codes: X007',
  ],
  [
    'a failed analysis beside the limit, under the same code',
    `${LIMIT}● [X007 info]: Could not reach the analysis server\n`,
    'runtime failure codes: X007',
  ],
]) {
  test(`${what} fails with the scanner's own code`, async () => {
    const result = await audit({ code: 1, stderr: summary(reasons), stdout });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /NOT SCANNED/u);
  });
}

test('any other exit code is kept, even with the output of a used-up limit', async () => {
  const stderr = summary('runtime failure codes: X007');
  const { status } = await audit({ code: OTHER_CODE, stderr, stdout: LIMIT });
  assert.equal(status, OTHER_CODE);
});

test('the code for the limit is not passed on from the scanner', async () => {
  const { status, stderr } = await audit({ code: NOT_SCANNED, stderr: 'temporary failure\n' });
  assert.equal(status, 1);
  assert.doesNotMatch(stderr, /NOT SCANNED/u);
});

test('a missing uvx fails and says so', async () => {
  const { status, stderr } = await run('');
  assert.equal(status, 1);
  assert.match(stderr, /could not start uvx/u);
});
