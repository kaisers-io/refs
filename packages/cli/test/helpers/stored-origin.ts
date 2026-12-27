import type { FakeRunner } from '@kaisers-io/refs-core';

const NO_MATCH = { exitCode: 1 };

/** Scripts what `ensureCheckoutOrigin` asks, and what git answers for a checkout with this one
 * origin and no rewrite of its own. */
const expectStoredOrigin = (runner: FakeRunner, url: string): void => {
  runner.expect('git config --includes -z --get-all remote.origin.url', { stdout: `${url}\0` });
  runner.expect('git config --local --includes -z --get-regexp ', NO_MATCH);
  runner.expect('git config --file .git', NO_MATCH);
};

export { expectStoredOrigin };
