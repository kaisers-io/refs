import { describe, expect, it } from 'vitest';
import { redactUrlsInText } from '../src/git-url-redact.ts';

// The scheme in `URL_USERINFO_IN_TEXT` is bounded, and that is load-bearing. The unbounded form
// `[a-z][a-z0-9+.-]*://` is a polynomial ReDoS: a long run of scheme-shaped characters makes the
// engine rescan the rest of the string from every start position. Measured on it against a run of
// `a` — 6 ms at 2 000 characters, 156 ms at 10 000, 2.5 s at 40 000 — and the input here is a child
// process's stderr, capped only by the runner's 64 MiB. No url scheme is 32 characters.
//
// The userinfo is not bounded, because a bound is a length past which a credential is printed. The
// second input shows it needs none.

const LENGTH = 200_000;
const LONG_INPUTS: readonly (readonly [string, string])[] = [
  ['like a scheme', 'a'.repeat(LENGTH)],
  ['like userinfo without an @', `https://${'a:'.repeat(LENGTH)}`],
  ['like many urls', 'a://b:'.repeat(LENGTH)],
];
// Generous by two orders of magnitude against the measured 24 ms, so this fails on the quadratic
// shape and not on a slow machine.
const REDACTION_BUDGET_MS = 1000;
const LONG_USERINFO_LENGTH = 2000;

describe('redacting urls inside a longer text', () => {
  it.each(LONG_INPUTS)('scans text %s in time proportional to its length', (_name, input) => {
    expect.hasAssertions();
    const started = performance.now();

    const result = redactUrlsInText(input);

    expect(result).toBe(input);
    expect(performance.now() - started).toBeLessThan(REDACTION_BUDGET_MS);
  });

  it('still redacts a url whose userinfo is as long as a signed token', () => {
    expect.hasAssertions();
    const token = 'x'.repeat(LONG_USERINFO_LENGTH);

    expect(redactUrlsInText(`fatal: https://u:${token}@example.com/o/r.git`)).toBe(
      'fatal: https://<redacted>@example.com/o/r.git',
    );
  });

  it('redacts through the last @ of a userinfo that holds one', () => {
    expect.hasAssertions();
    expect(redactUrlsInText("access 'https://u:p@ssWORD@example.com/r.git' and o@k.org")).toBe(
      "access 'https://<redacted>@example.com/r.git' and o@k.org",
    );
  });
});
