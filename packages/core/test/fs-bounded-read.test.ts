import { describe, expect, it } from 'vitest';
import type { PositionalReader } from '../src/fs-bounded-read.ts';
import { readBounded } from '../src/fs-bounded-read.ts';

// `readBounded` against a scripted handle, so read sizes are chosen rather than left to the
// filesystem: short reads are not EOF, the buffer is filled in place, and the cap is enforced on
// what is actually read — not only on the size `stat` reported before the read.

type ReadCall = { buffer: Buffer; length: number; offset: number; position: number };

/** A handle serving `content` at most `step` bytes per read, recording every call. */
const scriptedHandle = (
  content: string,
  step: number,
): { calls: ReadCall[]; handle: PositionalReader } => {
  const source = Buffer.from(content);
  const calls: ReadCall[] = [];
  const read = (...args: [Buffer, number, number, number]) => {
    const [buffer, offset, length, position] = args;
    calls.push({ buffer, length, offset, position });
    const bytesRead = source.copy(
      buffer,
      offset,
      position,
      Math.min(position + step, source.length),
    );
    return Promise.resolve({ buffer, bytesRead: Math.min(bytesRead, length) });
  };
  return { calls, handle: { read } as unknown as PositionalReader };
};

const STEP = 3;
const CONTENT = '{"name":"a"}';
const CAP = 16;
const STALE_SIZE = 4;

describe('reading up to a cap', () => {
  it('assembles short reads into the whole content, in one buffer, at advancing offsets', async () => {
    expect.hasAssertions();
    const { calls, handle } = scriptedHandle(CONTENT, STEP);
    const read = await readBounded(handle, CONTENT.length, CAP);
    expect(read.toString('utf8')).toBe(CONTENT);
    expect(calls.map((call) => call.offset)).toStrictEqual(
      calls.map((_call, index) => Math.min(index * STEP, CONTENT.length)),
    );
    // Sized from `stat`, so a file that does not grow is read into one buffer, never reallocated.
    expect(new Set(calls.map((call) => call.buffer)).size).toBe(1);
    expect(calls[0]?.buffer.length).toBe(CONTENT.length + 1);
  });

  it('stops at a read of nothing, with the content exactly at the cap', async () => {
    expect.hasAssertions();
    const atCap = 'x'.repeat(CAP);
    const { calls, handle } = scriptedHandle(atCap, STEP);
    await expect(readBounded(handle, CAP, CAP)).resolves.toStrictEqual(Buffer.from(atCap));
    // The last read starts at the cap and returns nothing: EOF, not the cap, ended it.
    expect(calls.map((call) => call.position)).toContain(CAP);
    expect(calls.filter((call) => call.position > CAP)).toStrictEqual([]);
  });

  it('refuses the first byte past the cap of a file that grew after its size was taken', async () => {
    expect.hasAssertions();
    // `stat` said `STALE_SIZE` bytes; the file now holds one more than the cap.
    const { handle } = scriptedHandle('x'.repeat(CAP + 1), STEP);
    await expect(readBounded(handle, STALE_SIZE, CAP)).rejects.toMatchObject({
      code: 'EFBIG',
    });
  });

  it('grows the buffer for a file longer than its size said, up to the cap', async () => {
    expect.hasAssertions();
    const { calls, handle } = scriptedHandle(CONTENT, STEP);
    const read = await readBounded(handle, 1, CAP);
    expect(read.toString('utf8')).toBe(CONTENT);
    expect(Math.max(...calls.map((call) => call.buffer.length))).toBeLessThanOrEqual(CAP + 1);
  });
});
