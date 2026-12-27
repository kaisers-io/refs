import { describe, expect, it } from 'vitest';
import { SpawnRunner } from '@kaisers-io/refs-core';
import { buildSshConfig } from '../helpers/doctor-support.ts';
import { checkSshAuth } from '../../src/commands/doctor-checks-ssh.ts';
import { testContext } from '../helpers/context.ts';

// Through the installed ssh, because what it takes for an option is the thing under test. `-V` makes
// ssh print its version and exit 0. No connection is made: `.invalid` never resolves, and a recent
// ssh refuses such a user name before it looks.

const KEY = 'host.invalid/acme/widget';
const URL_WITH_OPTION_SHAPED_USER = 'ssh://-V@host.invalid/acme/widget.git';

describe('refs doctor: an ssh user name that looks like an option', () => {
  it('is not reported ok', async () => {
    expect.hasAssertions();
    const { ctx } = testContext();
    ctx.runner = new SpawnRunner();
    const config = buildSshConfig({
      [KEY]: {
        default_branch: 'main',
        description: 'Widget',
        tag_format: 'v{version}',
        url: URL_WITH_OPTION_SHAPED_USER,
      },
    });

    const result = await checkSshAuth(ctx, config);

    expect(result?.status).toBe('warn');
    expect(result?.detail).toContain('-V@host.invalid');
  });
});
