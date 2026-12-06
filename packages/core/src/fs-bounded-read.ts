// Reading a file refs does not control: a manifest or declaration in a checkout, a skill file in
// the current project. `readFile` on such a path trusts it twice — that it is a regular file (a
// FIFO blocks the read, a device such as /dev/zero never ends) and that it is small. Here the type
// is checked on the opened descriptor, and the read stops one byte past the cap.
import type { FileHandle } from 'node:fs/promises';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

// Non-blocking, so opening a FIFO does not wait for a writer. POSIX only: Windows has no such
// flag, and there the type check after the open is what remains.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/** 4 MiB: generous for any real `package.json` or workspace declaration. Over it, the file is
 * reported unreadable — never treated as absent. */
const MANIFEST_MAX_BYTES = 4_194_304;

/** What `readBounded` needs of a file handle: positional reads. */
type PositionalReader = Pick<FileHandle, 'read'>;

const fail = (code: string, detail: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: ${detail}`), { code });

const openRegular = async (path: string): Promise<{ handle: FileHandle; size: number }> => {
  const handle = await open(path, OPEN_FLAGS);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      // A directory keeps the errno `readFile` reported for it.
      throw fail(stats.isDirectory() ? 'EISDIR' : 'ENOTREGULAR', path);
    }
    return { handle, size: stats.size };
  } catch (error) {
    await handle.close();
    throw error;
  }
};

/** Throws unless `path` opens as a regular file. Reads nothing. */
const assertRegularFile = async (path: string): Promise<void> => {
  const { handle } = await openRegular(path);
  await handle.close();
};

const GROWTH_FACTOR = 2;

/** `filled` bytes of `buffer` in a buffer twice as large, capped at `limit`. */
const grow = (buffer: Buffer, filled: number, limit: number): Buffer => {
  const larger = Buffer.allocUnsafe(Math.min(buffer.length * GROWTH_FACTOR, limit));
  buffer.copy(larger, 0, 0, filled);
  return larger;
};

/** Reads to EOF into one buffer sized from `size`, grown only if the file turns out longer, and
 * throws at the first byte beyond `maxBytes`. A short read is not EOF; only a read of nothing
 * is. */
const readBounded = async (
  handle: PositionalReader,
  size: number,
  maxBytes: number,
): Promise<Buffer> => {
  const limit = maxBytes + 1;
  let buffer: Buffer = Buffer.allocUnsafe(Math.min(size + 1, limit));
  for (let filled = 0; ;) {
    if (filled === limit) {
      throw fail('EFBIG', `more than ${maxBytes} bytes`);
    }
    buffer = filled === buffer.length ? grow(buffer, filled, limit) : buffer;
    // eslint-disable-next-line no-await-in-loop -- each read continues where the last stopped
    const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
    if (bytesRead === 0) {
      return buffer.subarray(0, filled);
    }
    filled += bytesRead;
  }
};

/** The UTF-8 content of `path`, which must be a regular file of at most `maxBytes`. Otherwise
 * throws with `code` `EISDIR`, `ENOTREGULAR` or `EFBIG` (or the open's own errno). The type check
 * and the read use one descriptor, so what was checked is what is read. */
const readRegularFile = async (path: string, maxBytes: number): Promise<string> => {
  const { handle, size } = await openRegular(path);
  try {
    if (size > maxBytes) {
      throw fail('EFBIG', path);
    }
    const content = await readBounded(handle, size, maxBytes);
    return content.toString('utf8');
  } finally {
    await handle.close();
  }
};

export { MANIFEST_MAX_BYTES, OPEN_FLAGS, assertRegularFile, readBounded, readRegularFile };
export type { PositionalReader };
