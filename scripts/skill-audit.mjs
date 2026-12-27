// Runs Snyk's agent scan over `skills/`, the engine behind the verdict skills.sh publishes.
//
//   node scripts/skill-audit.mjs        (or: pnpm skill:audit)
//
// Needs `uvx` and SNYK_TOKEN. Exit codes:
//
//   0   scanned, nothing found
//   75  not scanned: the service's daily limit is used up
//   *   anything else, with the scanner's own code: a finding, a bad token, any other failure.
//       A scanner that itself ends with 75 for another reason becomes 1.
//
// The limit gets a code of its own because it says nothing about the skill, and in CI it was the
// cause of nearly every red run. 75 is EX_TEMPFAIL from sysexits.h: try again later.
import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

const NOT_SCANNED = 75;

// Flags:
//   --ci                          exit non-zero on any finding, and also when no token is usable, so
//                                 a run that analyzed nothing fails rather than reporting a clean
//                                 skill.
//   --dangerously-run-mcp-servers required by --ci unconditionally, because a CI run cannot answer
//                                 the per-server consent prompt. It starts every stdio MCP server in
//                                 the scanned tree, and is inert only because the target holds
//                                 skills and no MCP config.
//   --ignore-risks                third_party_content_exposure — the scanner's risk name for the
//                                 accurate observation that refs reads source selected by the user.
//                                 Argued in docs/security.md. This is the whole waiver; every other
//                                 risk or failure, known or new, fails.
// The target is `skills` rather than `skills/refs` because discovery is one level deep
// (`<path>/<name>/SKILL.md`), so the parent is the narrowest path that still finds everything.
const COMMAND = [
  'snyk-agent-scan@0.7.4',
  'scan',
  '--skills',
  '--ci',
  '--dangerously-run-mcp-servers',
  '--ignore-risks',
  'third_party_content_exposure',
  'skills',
];

const countOf = (text, pattern) => [...text.matchAll(pattern)].length;

/** Whether the used-up limit is all that went wrong. The scanner's code for it, X007, covers every
 * failed analysis, so the code alone proves nothing: each X007 has to carry the message about the
 * limit, and the summary has to name no risk and no other code. */
const onlyLimitReached = (output) => {
  const text = stripVTControlCharacters(output).replaceAll(/\s+/gu, ' ');
  const failures = countOf(text, /\[X\d+/gu);
  const limits = countOf(text, /\[X007[^\]]*\]: Daily usage limit reached/gu);
  return (
    limits > 0 &&
    limits === failures &&
    text.includes('exiting with code 1 (runtime failure codes: X007).')
  );
};

const child = spawn('uvx', COMMAND, { stdio: ['inherit', 'pipe', 'pipe'] });
const chunks = [];
const tee = (stream, target) => {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    chunks.push(chunk);
    target.write(chunk);
  });
};
tee(child.stdout, process.stdout);
tee(child.stderr, process.stderr);
child.on('error', (error) => {
  console.error(`skill-audit: could not start uvx: ${error.message}`);
});
child.on('close', (code) => {
  if (code === 0) {
    return;
  }
  if (code === 1 && onlyLimitReached(chunks.join(''))) {
    console.error('skill-audit: NOT SCANNED — the daily limit of the scanning service is used up');
    process.exitCode = NOT_SCANNED;
    return;
  }
  // `null` when a signal ended it, negative when it never started.
  process.exitCode = code > 0 && code !== NOT_SCANNED ? code : 1;
});
