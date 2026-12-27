// Prints the CHANGELOG.md section of one released version, which release.yml publishes as the
// release notes.
//
//   node scripts/changelog-section.mjs <version> [changelog]
//
// Exits 1 when the version has no `## [<version>] - <date>` heading, or nothing but blank lines
// under it. The release workflow runs it twice: in `verify`, so that a missing or empty section
// stops the release before anything is published, and in `announce`, for the text itself.
import { readFile } from 'node:fs/promises';

const ARGUMENTS_START = 2;
const NOT_FOUND = -1;

const [version, path = 'CHANGELOG.md'] = process.argv.slice(ARGUMENTS_START);

const fail = (message) => {
  console.error(`::error::${message}`);
  process.exit(1);
};

if (version === undefined || version === '') {
  fail('usage: changelog-section.mjs <version> [changelog]');
}

const text = await readFile(path, 'utf8');
const lines = text.split('\n');
const start = lines.findIndex((line) => line.startsWith(`## [${version}] - `));
if (start === NOT_FOUND) {
  fail(
    `${path} has no '## [${version}] - <date>' heading — the entry for this release is probably still under '## [Unreleased]'`,
  );
}

const rest = lines.slice(start + 1);
const end = rest.findIndex((line) => line.startsWith('## ['));
const section = end === NOT_FOUND ? rest : rest.slice(0, end);
if (section.every((line) => line.trim() === '')) {
  fail(`the ${path} section for ${version} is empty — nothing to put in the release`);
}

process.stdout.write(end === NOT_FOUND ? section.join('\n') : `${section.join('\n')}\n`);
