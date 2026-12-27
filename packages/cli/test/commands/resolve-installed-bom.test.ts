import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveInstalled } from '../../src/commands/resolve-installed.ts';
import { tmpdir } from 'node:os';

const BOM = '\uFEFF';

describe('resolveInstalled with a UTF-8 BOM manifest', () => {
  it('reads the installed version from a BOM-prefixed package.json', async () => {
    expect.hasAssertions();
    const project = await mkdtemp(join(tmpdir(), 'refs-installed-bom-'));
    try {
      const pkgDir = join(project, 'node_modules', 'bom-pkg');
      await mkdir(pkgDir, { recursive: true });
      await writeFile(
        join(pkgDir, 'package.json'),
        `${BOM}${JSON.stringify({ name: 'bom-pkg', version: '3.2.1' })}`,
      );

      await expect(resolveInstalled(project, 'bom-pkg')).resolves.toMatchObject({
        name: 'bom-pkg',
        status: 'found',
        version: '3.2.1',
      });
    } finally {
      await rm(project, { force: true, recursive: true });
    }
  });
});
