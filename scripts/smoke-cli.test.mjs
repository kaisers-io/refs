// The smoke script guards a release before and after publishing, so it has to fail when refs does.
// These cases run it against a stand-in `refs` that answers like the real one, with one command
// broken at a time. Run: node --test scripts/smoke-cli.test.mjs
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { devNull, tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { text } from 'node:stream/consumers';

const EXECUTABLE = 0o755;
const VERSION = '1.2.3';

const STAND_IN = `#!/usr/bin/env node
const { existsSync, mkdirSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const [command, argument] = process.argv.slice(2);
const home = process.env.REFS_HOME;
const checkout = join(home, 'checkout');
const configured = existsSync(checkout);
const key = 'local/fixture';
const answers = {
  '--version': () => '${VERSION}',
  add: () => (mkdirSync(checkout, { recursive: true }), { key, entry: { url: argument } }),
  doctor: () => ({ checks: [{ name: 'node', status: 'ok' }] }),
  init: () => ({ config: 'seeded' }),
  list: () => (configured ? [{ key }] : []),
  remove: () => (rmSync(checkout, { recursive: true }), { key }),
  resolve: () => ({ checkout: { status: 'managed' }, key, local_path: checkout }),
  sync: () => ({ results: [{ key, status: process.env.SYNC_STATUS ?? 'fresh' }] }),
};
const data = answers[command]();
if (command === '--version') {
  console.log(data);
} else if (command === 'resolve' && !configured) {
  console.log(JSON.stringify({ error: { reason: 'unmatched_query' }, ok: false }));
  process.exitCode = 4;
} else {
  console.log(JSON.stringify({ data, ok: true }));
}
if (command === process.env.FAILING) {
  process.exitCode = 1;
}
`;

const run = async (args, env) => {
  const child = spawn('bash', args, { env });
  const closed = once(child, 'close');
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [status] = await closed;
  return { status, stderr, stdout };
};

const smoke = async (env) => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-smoke-test-'));
  try {
    const bin = join(dir, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'refs'), STAND_IN);
    await chmod(join(bin, 'refs'), EXECUTABLE);
    return await run([join(import.meta.dirname, 'smoke-cli.sh'), VERSION], {
      ...process.env,
      ...env,
      // The developer's own config can sign tags, which the fixture's `git tag` then fails on.
      GIT_CONFIG_GLOBAL: devNull,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
    });
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

test('passes when every command works', async () => {
  const { status, stderr, stdout } = await smoke({});
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.match(stdout, /smoke OK: refs 1\.2\.3/u);
});

for (const command of ['init', 'doctor', 'add', 'list', 'sync', 'resolve', 'remove']) {
  test(`fails when refs ${command} exits nonzero with an ok envelope`, async () => {
    const { status, stderr, stdout } = await smoke({ FAILING: command });
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`refs ${command} exited 1`, 'u'));
    assert.doesNotMatch(stdout, /smoke OK/u);
  });
}

test('fails when a reference did not sync, whatever the exit code', async () => {
  const { status, stderr } = await smoke({ SYNC_STATUS: 'failed' });
  assert.equal(status, 1);
  assert.match(stderr, /smoke FAILED: sync/u);
});
