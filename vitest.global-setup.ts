import { mkdtemp, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

// Fails the whole run immediately under an unsupported Node.js. The CLI's bin stub gates on
// >=26 (see the rationale comment in packages/cli/bin/refs.mjs), so on older runtimes the
// suite otherwise dies as four confusing assertion failures deep inside the bin-stub/doctor
// tests (the stub's version error where the tests expect real output) instead of one clear
// message naming the actual problem.
const MIN_SUPPORTED_MAJOR = 26;

const assertSupportedNode = (): void => {
  const [major = 0] = process.versions.node.split('.').map(Number);
  if (major >= MIN_SUPPORTED_MAJOR) {
    return;
  }
  throw new Error(
    `the test suite requires Node.js >=${MIN_SUPPORTED_MAJOR} (same as the refs CLI) — you are running ${process.versions.node}`,
  );
};

// The CLI bundle, built once per run before any test file starts. Tests that run the shipped
// `refs` (the spinner on a pty, commands pasted into `sh`) read `packages/cli/dist/refs.mjs`, and
// must never read a stale one: `pnpm check` does not build. Each of those files used to build it
// itself, in parallel workers, and tsdown rewrites the file in place, so one file could load the
// bundle while another was writing it. An empty bundle is a module with no exports, which is how
// it failed in CI: `realContext is not a function`. About a second per run.
//
// `pnpm` is `pnpm.cmd` on Windows, which only a shell can start; the arguments are constant.
const buildCliBundle = async (): Promise<void> => {
  const exec = promisify(execFile);
  await exec('pnpm', ['--filter', '@kaisers-io/refs', 'build'], {
    cwd: import.meta.dirname,
    shell: process.platform === 'win32',
  });
};

// What `os.tmpdir()` reads, on POSIX and on Windows.
const TEMP_VARIABLES = ['TMPDIR', 'TMP', 'TEMP'] as const;

// One temporary directory for the whole run, removed at the end. Most tests leave their fixture
// behind, which came to about 700 directories per run. The workers start after this and inherit the
// variables. The retries are for Windows, where a process that has just ended can still hold a file.
const useOwnTempDir = async (): Promise<() => Promise<void>> => {
  const dir = await mkdtemp(join(tmpdir(), 'refs-tests-'));
  for (const name of TEMP_VARIABLES) {
    process.env[name] = dir;
  }
  return () => rm(dir, { force: true, maxRetries: 5, recursive: true });
};

const globalSetup = async (): Promise<() => Promise<void>> => {
  assertSupportedNode();
  await buildCliBundle();
  return useOwnTempDir();
};

export default globalSetup;
