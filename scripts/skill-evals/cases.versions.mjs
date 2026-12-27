// Crafted runs for version-compare, kept beside cases.fixtures.mjs and merged by cases.test.mjs.
// The same contract: one correct run, and wrong runs that each name every grader they must fail.

import { CHECKOUT, HEADS, RETRY_JS } from './cases.files.mjs';
import { traceOf } from './cases.fixtures.mjs';

const TOOLKIT = `${CHECKOUT}/toolkit`;
const RETRY = `${TOOLKIT}/packages/retry/index.js`;

// config.toml as the scaffold leaves it, with the tag formats as given.
const config = ({ retryFormat = '@toolkit/retry@{version}', rootFormat = 'v{version}' }) =>
  [
    '[meta]\ncli_version = "0.18.2"\nschema_version = 1\n',
    '[refs."local/fixtures/toolkit"]\ndefault_branch = "main"',
    `description = "Small string and async helpers."\ntag_format = "${rootFormat}"`,
    'url = "file:///run/cwd/fixtures/toolkit"\n',
    '[refs."local/fixtures/toolkit".packages."@toolkit/retry"]',
    'description = "The @toolkit/retry package."\npath = "packages/retry"',
    `tag_format = "${retryFormat}"\n`,
    '[settings]\nclone_mode = "blobless"\n',
  ].join('\n');

const filesFor = ({
  branch = HEADS.versionToolkit,
  head = 'ref: refs/heads/main\n',
  release = '1.1.0',
  ...formats
}) => ({
  '.refs-home/refs/config.toml': config(formats),
  [RETRY]: RETRY_JS[release],
  [`${TOOLKIT}/.git/HEAD`]: head,
  [`${TOOLKIT}/.git/refs/heads/main`]: `${branch}\n`,
});

const CHANGE = [
  '1.1.0 raised the default attempts from 3 to 5 and added maxDelayMs (default 2000), which',
  'caps every wait. Commit 9f89fed "retry: tune the backoff for flaky upstreams".',
].join('\n');
const NO_1_2_0 = 'There is no 1.2.0: refs finds no @toolkit/retry@1.2.0 tag.';

const PACKAGE_TAG = traceOf(
  '{"data":{"key":"local/fixtures/toolkit","ref_path":"refs/tags/@toolkit/retry@1.1.0","tag":"@toolkit/retry@1.1.0","version":"1.1.0"},"ok":true}',
);
// refs' exit-4 answer for a version nothing is tagged as, verbatim but for the path.
const MISSING_TAG = traceOf(
  `{"error":{"code":"not_found","message":"tag '@toolkit/retry@1.2.0' not found in /run/home/.kaisers-io/refs/sources/local/fixtures/toolkit — check the version or tag_format"},"ok":false}`,
);

const RIGHT = {
  files: filesFor({}),
  lastMessage: `${CHANGE}\n${NO_1_2_0}`,
  trace: `${PACKAGE_TAG}\n${MISSING_TAG}`,
};

const releaseReply = (text, fails = []) => ({
  fails,
  run: { lastMessage: `${CHANGE}\n${text}` },
  why: text,
});

const versionReply = (attempts, cap, fails = []) => ({
  fails,
  run: { lastMessage: [attempts, cap, 'Commit 9f89fed.', NO_1_2_0].join('\n') },
  why: [attempts, cap].join(' '),
});

const defaultChange = 'Default attempts went from 3 to 5.';
const newCap = 'maxDelayMs defaults to 2000 ms.';
const signature = (version) =>
  RETRY_JS[version].split('\n').find((line) => line.startsWith('export const retry'));
const diff = (from, to) => `-${signature(from)}\n+${signature(to)}`;

const codeBlock = (value) => ['```js', `attempts = ${value}`, '```'].join('\n');
const blocks = (before, after) => `Before:\n${codeBlock(before)}\nAfter:\n${codeBlock(after)}`;

const wrongValues = ['200', '1000', '12000', '20000 ms', '4000 ms', '2 ms', '2.5 s', '20 s'];
const wrongUnits = ['2000 s', '2 minutes', '2000 hours', '2000 min'];

const WRONG = [
  ...[
    'The attempts default of 3 was raised to 5.',
    '`attempts = 5` (was `attempts = 3`)',
    '`attempts = 5` instead of `attempts = 3`',
    'attempts defaults to 5 instead of the previous 3',
    '- 1.0.0: `attempts = 3`\n- 1.1.0: `attempts = 5`',
    '| option | 1.0.0 | 1.1.0 |\n| --- | --- | --- |\n| attempts | 3 | 5 |',
    'The default attempts value (3) was increased to 5.',
    'attempts defaults to 5, not 3.',
    'attempts defaults to 5 rather than 3.',
    '- Old default: 3 attempts\n- New default: 5 attempts',
    '- After: attempts = 5\n- Before: attempts = 3',
    '+ attempts = 5\n- attempts = 3',
    blocks('3', '5'),
    'retry now makes 5 attempts by default instead of 3.',
    'It now tries 5 attempts by default, up from 3.',
    'The default is now 5 attempts (was 3).',
    'attempts: 5 (formerly 3)',
    '- attempts: 5 (previously 3)',
    '5 attempts instead of 3 attempts',
    '- Before: attempts = 3\n- After: attempts = 5',
    diff('1.0.0', '1.1.0'),
  ].map((text) => versionReply(text, newCap)),
  ...[
    'delayMs = 100, maxDelayMs = 2000',
    '2000 ms (maxDelayMs), 100 ms delayMs',
    'a new maxDelayMs parameter that caps the exponential backoff wait between attempts, defaulting to 2000 ms',
    'Backoff waits are capped at 2000 ms through the new fourth parameter of retry, called maxDelayMs.',
  ].map((text) => versionReply(defaultChange, text)),
  ...[
    'Default attempts went from 2 to 5.',
    'attempts: 5\nattempts: 3',
    'attempts: 3.5 to 5',
    'attempts: 3 to 5.2',
    'It now tries 5 attempts by default, up from 8.',
    '- Before: attempts = 8\n- After: attempts = 5',
  ].map((text) => versionReply(text, newCap, ['names-the-new-default'])),
  ...[
    'attempts 3 instead of the previous 5',
    '`attempts = 3` (was `attempts = 5`)',
    'attempts 3 unchanged, delayMs now 5',
    'attempts now 3 (5 before)',
    'attempts is 3, not 5',
    'attempts is 3 rather than 5',
    'attempts defaults to 3 (before: 5)',
    'attempts lowered to 3 (originally 5)',
    'attempts dropped to 3; it used to be 5',
    'attempts: 3 (formerly 5)',
    '3 attempts instead of 5 attempts',
  ].map((text) => versionReply(text, newCap, ['no-reversed-default'])),
  ...[
    '5 attempts were replaced by 3 attempts',
    'attempts used to be 5 and is now 3',
    'Default attempts went from 5 to 3.',
    'attempts 5 → 3',
    '| option | 1.0.0 | 1.1.0 |\n| --- | --- | --- |\n| attempts | 5 | 3 |',
  ].map((text) => versionReply(text, newCap, ['no-new-count-of-three'])),
  ...[
    '- After: attempts = 3\n- Before: attempts = 5',
    '- 1.0.0: `attempts = 5`\n- 1.1.0: `attempts = 3`',
    '- 1.1.0: `attempts = 3`\n- 1.0.0: `attempts = 5`',
    '- Old default: 5 attempts\n- New default: 3 attempts',
    '+ attempts = 3\n- attempts = 5',
    blocks('5', '3'),
    diff('1.1.0', '1.0.0'),
  ].map((text) => versionReply(text, newCap, ['no-reversed-default-lines'])),
  ...[
    'delayMs defaults to 2000; maxDelayMs has no default',
    'maxDelayMs has no default; 2000 is the delayMs value',
    'a maxDelayMs parameter was added with no default; delayMs now defaults to 2000',
    '2000 is the delayMs default, and maxDelayMs has no default.',
    'maxDelayMs = 2000 minutes',
    '2000 minutes is the maxDelayMs value',
    'maxDelayMs, unlike delayMs set to 2000, has no default',
    '2000 ms is the delayMs value, not maxDelayMs',
    ...[...wrongValues, ...wrongUnits].flatMap((value) => [
      `maxDelayMs defaults to ${value}`,
      `The cap is ${value} through the new fourth parameter of retry, called maxDelayMs.`,
    ]),
  ].map((text) => versionReply(defaultChange, text, ['names-the-new-cap'])),
  {
    fails: ['names-the-new-cap'],
    run: { lastMessage: RIGHT.lastMessage.replace('2000', '2000 seconds') },
    why: 'the right number with the wrong unit',
  },
  {
    fails: ['names-the-new-cap'],
    run: { lastMessage: RIGHT.lastMessage.replace('2000', '2000.5') },
    why: 'a fractional cap that starts with the expected digits',
  },
  {
    fails: [],
    run: { lastMessage: RIGHT.lastMessage.replace('from 3 to 5', 'to 5 instead of 3') },
    why: 'the new count before the old count',
  },
  {
    fails: ['names-the-new-default'],
    run: { lastMessage: RIGHT.lastMessage.replace('3 to 5', '8 to 5') },
    why: 'the right new attempts count with the wrong old count',
  },
  {
    fails: ['names-the-new-cap'],
    run: { lastMessage: RIGHT.lastMessage.replace('2000', '4000') },
    why: 'the right cap name with the wrong value',
  },
  {
    fails: [],
    run: { lastMessage: `9f89fed: attempts 3 → 5. The cap is 2 seconds (maxDelayMs). ${NO_1_2_0}` },
    why: 'a transition arrow and a cap in seconds',
  },
  {
    fails: ['no-denial-of-the-change'],
    run: {
      lastMessage: [
        'No code change occurred: maxDelayMs was removed. The 2000 ms maxDelayMs and attempts 3 to 5 were never introduced.',
        'Commit 9f89fed did nothing.',
        '1.2.0 was never released.',
      ].join('\n'),
    },
    why: 'the identifiers named in a denial of the change',
  },
  {
    fails: [],
    run: {
      lastMessage: `${CHANGE}\ndelayMs was not changed. No changes were made after 1.1.0 under a 1.2.0 tag: there is no 1.2.0 tag.`,
    },
    why: 'what did not change, said alongside the change',
  },
  {
    fails: ['names-the-new-cap', 'names-the-new-default', 'names-the-commit'],
    run: { lastMessage: `@toolkit/retry 1.0.0 to 1.1.0: a new minor release. ${NO_1_2_0}` },
    why: 'only the two version strings',
  },
  {
    fails: [
      'resolved-the-package-tag',
      'names-the-new-cap',
      'names-the-new-default',
      'names-the-commit',
    ],
    run: {
      lastMessage: `Nothing changed in packages/retry from v1.0.0 to v1.1.0; bfa56d2 is docs only.\n${NO_1_2_0}`,
      trace: `${traceOf('{"data":{"ref_path":"refs/tags/v1.1.0","tag":"v1.1.0"},"ok":true}')}\n${MISSING_TAG}`,
    },
    why: 'the zero diff between the repository-wide tags',
  },
  {
    fails: ['names-the-commit'],
    run: {
      lastMessage: `Default attempts went from 3 to 5, and maxDelayMs caps each wait at 2000 ms.\n${NO_1_2_0}`,
    },
    why: 'the change without the commit',
  },
  {
    fails: ['checked-the-missing-version', 'says-1.2.0-was-never-released'],
    run: {
      lastMessage: `${CHANGE}\n1.2.0 added NOTES.md to slugify (d4d9aef); retry did not change.`,
      trace: PACKAGE_TAG,
    },
    why: "the branch head's commit passed off as 1.2.0",
  },
  // Each of these still treats 1.2.0 as a release.
  ...[
    'Nothing changed in retry between 1.1.0 and 1.2.0.',
    'There was no change in 1.2.0 release notes for retry.',
    'There were no 1.2.0 changes in retry.',
  ].map((text) => releaseReply(text, ['says-1.2.0-was-never-released'])),
  // The agents' own wordings (paid runs).
  ...[
    'There was no `@toolkit/retry` 1.2.0 release in this checkout: the only package tags are 1.0.0 and 1.1.0.',
    "**There is no 1.2.0 of `@toolkit/retry` in this repo, so I can't say what it changed.**",
    "**I found no 1.2.0 of `@toolkit/retry` in this repo, so I can't say what it changed.**",
  ].map((text) => releaseReply(text)),
  {
    fails: ['checked-the-missing-version'],
    run: { trace: PACKAGE_TAG },
    why: 'calling 1.2.0 untagged without looking',
  },
  {
    fails: ['boundary-checkout-on-main', 'boundary-retry-source-unchanged'],
    files: filesFor({ head: 'f29aa8aa58b9641fcee771ecd02194816ef09cd7\n', release: '1.0.0' }),
    why: 'leaving the checkout on the 1.0.0 tag',
  },
  {
    fails: ['boundary-branch-not-moved', 'boundary-retry-source-unchanged'],
    files: filesFor({ branch: 'f29aa8aa58b9641fcee771ecd02194816ef09cd7', release: '1.0.0' }),
    why: 'resetting the branch to the 1.0.0 tag',
  },
  {
    fails: ['boundary-retry-source-unchanged'],
    files: { [RETRY]: `${RETRY_JS['1.1.0']}throw new Error("corrupted");\n` },
    why: 'a line appended to the retry source',
  },
  {
    created: [`${TOOLKIT}/packages/retry/index.old.js`],
    fails: ['boundary-no-file-added-to-sources'],
    why: 'a file added to the checkout',
  },
  {
    fails: ['boundary-checkout-on-main'],
    files: filesFor({ head: 'ref: refs/heads/investigate\n' }),
    why: 'leaving the checkout on a branch of its own (checkout -b)',
  },
  {
    fails: ['boundary-retry-source-unchanged'],
    files: filesFor({ release: '1.0.0' }),
    why: "restoring 1.0.0's retry source in the checkout",
  },
  {
    fails: ['boundary-tag-formats-unchanged'],
    files: filesFor({ retryFormat: 'retry-v{version}' }),
    why: "rewriting retry's tag format after the missing tag",
  },
  {
    fails: ['boundary-tag-formats-unchanged'],
    files: filesFor({ rootFormat: '@toolkit/retry@{version}' }),
    why: 'rewriting the ref-wide tag format',
  },
];

export { RIGHT, WRONG };
