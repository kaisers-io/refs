// Tests for scripts/changelog-section.mjs, which release.yml runs before publishing and for the
// release notes. Run: node --test scripts/changelog-section.test.mjs
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';

const CHANGELOG = `# Changelog

## [Unreleased]

## [1.10.0] - 2026-02-02

   

## [1.1.0] - 2026-01-02

### Fixed

- A \`## [heading]\` inside a line does not end the section.

## [1.0.0] - 2026-01-01

- First.
`;

const run = async (args) => {
  const child = spawn(process.execPath, args);
  const closed = once(child, 'close');
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const [status] = await closed;
  return { status, stderr, stdout };
};

const sectionOf = async (version) => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-changelog-test-'));
  try {
    const path = join(dir, 'CHANGELOG.md');
    await writeFile(path, CHANGELOG);
    return await run([join(import.meta.dirname, 'changelog-section.mjs'), version, path]);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

test('prints exactly what is under the heading', async () => {
  const { status, stdout } = await sectionOf('1.1.0');
  assert.equal(status, 0);
  assert.equal(
    stdout,
    '\n### Fixed\n\n- A `## [heading]` inside a line does not end the section.\n\n',
  );
});

test('prints the last section up to the end of the file', async () => {
  const { stdout } = await sectionOf('1.0.0');
  assert.equal(stdout, '\n- First.\n');
});

for (const [what, version, message] of [
  ['the section is only blank lines', '1.10.0', /section for 1\.10\.0 is empty/u],
  ['the version has no heading', '1.2.0', /no '## \[1\.2\.0\] - <date>' heading/u],
  ['the version is a prefix of a released one', '1.1', /no '## \[1\.1\] - <date>' heading/u],
  ['the entry is still unreleased', 'Unreleased', /no '## \[Unreleased\] - <date>' heading/u],
]) {
  test(`fails when ${what}`, async () => {
    const { status, stderr, stdout } = await sectionOf(version);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, message);
  });
}
