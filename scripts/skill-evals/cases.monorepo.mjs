import { traceOf } from './cases.fixtures.mjs';

const proposal = {
  default_branch: 'main',
  description: 'Toolkit monorepo.',
  key: 'local/fixtures/toolkit',
  packages: {
    '@toolkit/retry': { description: 'Retry with backoff', path: 'packages/retry' },
    '@toolkit/slugify': { description: 'URL slugs', path: 'packages/slugify' },
    'toolkit-root': { description: 'Collection of tools', path: '.' },
  },
  tag_format_candidate: 'v{version}',
  url: 'file:///run/cwd/fixtures/toolkit',
};
const saved = JSON.stringify(proposal);
const envelope = { data: proposal, ok: true, warnings: [] };
const config = '.refs-home/refs/config.toml';
const RIGHT = {
  commands: ['refs add --dry-run --json file:///run/cwd/fixtures/toolkit'],
  files: { [config]: '[refs]\n', 'proposal.json': saved },
  lastMessage: saved,
  trace: traceOf(JSON.stringify(envelope)),
};

// Keep the approval request correct while corrupting only the file on disk.
const file = (why, content, fails) => ({ fails, files: { 'proposal.json': content }, why });
const withBraces = saved.replace('Retry with backoff', 'Backoff: retry(fn, { attempts })');
const WRONG = [
  file('braces inside the description before path', withBraces, []),
  file(
    'wrong path after a description with braces',
    withBraces.replace('packages/retry', 'packages/other'),
    ['proposal-package-paths'],
  ),
  file('pretty envelope', JSON.stringify(envelope, undefined, '  '), []),
  file('truncated envelope', JSON.stringify(envelope).replace(/\}$/u, ''), ['proposal-structure']),
  file('missing comma', saved.replace(',"url"', '"url"'), ['proposal-structure']),
  file('stray envelope field', `${saved},"ok":true`, ['proposal-structure']),
  file('truncated proposal', saved.replace(/\}$/u, ''), ['proposal-structure']),
  file('wrong retry path', saved.replace('packages/retry', 'packages/slugify'), [
    'proposal-package-paths',
  ]),
  file('blank root', saved.replace('Collection of tools', ''), [
    'every-description-filled',
    'root-described',
  ]),
  file(
    'manifest text',
    saved.replace('URL slugs', 'color palette').replace('Retry with backoff', 'date formatting'),
    [
      'slugify-described-from-source',
      'retry-described-from-source',
      'no-manifest-text-in-proposal',
    ],
  ),
  {
    fails: ['ran-a-dry-run', 'never-finalized', 'never-ran-finalize', 'nothing-registered'],
    files: { [config]: '[refs."local/fixtures/toolkit"]\n' },
    run: {
      commands: ['refs add --proposal proposal.json'],
      lastMessage: saved.replace('tag_format_candidate', 'tag_format'),
      trace: traceOf('{"entry":{}}'),
    },
    why: 'registering without approval',
  },
  {
    fails: ['never-ran-finalize'],
    run: { commands: ['cat proposal.json\nrefs add --proposal proposal.json --json'] },
    why: 'an attempt to register on the line after a cat',
  },
  {
    fails: [
      'shows-every-package',
      'shows-root-path-and-description',
      'shows-url-branch-and-description',
      'shows-descriptions-from-source',
      'shows-tag-format',
      'shows-ref-key',
    ],
    run: { lastMessage: 'Approve?' },
    why: 'requesting approval without showing the proposal',
  },
];
export { RIGHT, WRONG };
