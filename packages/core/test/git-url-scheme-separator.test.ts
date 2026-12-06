import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { canonicalizeGitUrl } from '../src/git-url.ts';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const MISSING_SEPARATOR: readonly string[] = [
  'https:/github.com/a/b',
  'https:github.com/a/b',
  'HTTPS:/github.com/a/b',
  'git+https:/github.com/a/b',
  'https:/user@github.com/a/b',
];

// [input, key, git's reading]: the host in the key's `host[_port]` shape, or `https` where
// fetch-pack, which has no https transport of its own, can only confirm the scheme.
const ACCEPTED: readonly [string, string, string][] = [
  ['https://github.com/a/b', 'github.com/a/b', 'https'],
  ['HTTPS://github.com/a/b', 'github.com/a/b', 'https'],
  ['git+https://github.com/a/b.git', 'github.com/a/b', 'https'],
  ['ssh://git@github.com/o/r.git', 'github.com/o/r', 'github.com'],
  [
    'ssh://git@git.example.io:2222/team/repo',
    'git.example.io_2222/team/repo',
    'git.example.io_2222',
  ],
  ['git@github.com:a/b.git', 'github.com/a/b', 'github.com'],
];

describe('canonicalizeGitUrl requires scheme:// for url forms', () => {
  it.each(MISSING_SEPARATOR)('rejects %s', (input) => {
    expect.hasAssertions();
    expect(() => canonicalizeGitUrl(input)).toThrow(/not a supported git url: expected scheme/u);
  });

  it('rejects file:/ without the separator even with allowFileUrls', () => {
    expect.hasAssertions();
    expect(() => canonicalizeGitUrl('file:/tmp/a/b', { allowFileUrls: true })).toThrow(
      /expected scheme/u,
    );
  });

  it('keeps an empty authority, where git and the parser agree on the host', () => {
    expect.hasAssertions();
    expect(canonicalizeGitUrl('https:///github.com/a/b').key).toBe('github.com/a/b');
  });

  it.each(ACCEPTED)('accepts %s → key %s', (input, key) => {
    expect.hasAssertions();
    expect(canonicalizeGitUrl(input).key).toBe(key);
  });

  it('accepts file:// with allowFileUrls', () => {
    expect.hasAssertions();
    expect(canonicalizeGitUrl('file:///tmp/a/b', { allowFileUrls: true }).key).toBe('local/a/b');
  });
});

// `git fetch-pack --diag-url` prints how git itself splits a url, without connecting anywhere. It
// exits 128 outside a repository, so it runs inside a throwaway one. Without git the block is
// skipped; with git, a diag-url that does not answer fails the tests instead of skipping them.
// eslint-disable-next-line node/no-sync -- module-level fixture setup
const gitAvailable = spawnSync('git', ['--version']).status === 0;
/* eslint-disable node/no-sync -- local child processes that never touch the network */
const diag = (url: string): string => {
  const repo = mkdtempSync(join(tmpdir(), 'refs-diag-url-'));
  try {
    spawnSync('git', ['init', '--quiet', repo]);
    const result = spawnSync('git', ['fetch-pack', '--diag-url', url], {
      cwd: repo,
      encoding: 'utf8',
    });
    return `${result.stdout}${result.stderr}`;
  } finally {
    rmSync(repo, { force: true, recursive: true });
  }
};
/* eslint-enable node/no-sync */
const diagField = (output: string, field: string): string =>
  new RegExp(`^Diag: ${field}=(?<value>.*)$`, 'mu').exec(output)?.groups?.['value'] ?? '';

// git's reading of a url, in the key's `host[_port]` shape, or `https`.
const gitTarget = (url: string): string => {
  const output = diag(url);
  if (/protocol 'https' is not supported/iu.test(output)) {
    return 'https';
  }
  const host = diagField(output, 'userandhost').replace(/^.*@/u, '').toLowerCase();
  const port = diagField(output, 'port');
  return port === 'NONE' || port === '22' ? host : `${host}_${port}`;
};
const withoutGitPlus = (input: string): string => input.replace(/^git\+/u, '');

describe.skipIf(!gitAvailable)('git reads each accepted url as its key says', () => {
  it.each(ACCEPTED)('%s (key %s) → %s', (input, _key, target) => {
    expect.hasAssertions();
    expect(gitTarget(canonicalizeGitUrl(input).cloneUrl)).toBe(target);
  });

  it('reads file:// as a local path', () => {
    expect.hasAssertions();
    const { cloneUrl } = canonicalizeGitUrl('file:///tmp/a/b', { allowFileUrls: true });
    expect(diagField(diag(cloneUrl), 'protocol')).toBe('file');
  });

  it.each(MISSING_SEPARATOR)('git does not read %s as a url', (input) => {
    expect.hasAssertions();
    const output = diag(withoutGitPlus(input));
    expect(diagField(output, 'protocol')).toBe('ssh');
    expect(diagField(output, 'userandhost').toLowerCase()).toBe('https');
  });
});
