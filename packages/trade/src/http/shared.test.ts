// @layer unit. S3 R19: the bounded body read the transports share.
import { describe, expect, it } from 'vitest';
import { readBounded, userAgentOf } from './shared.ts';

/** A stream of `sizes.length` chunks of the given sizes, recording whether it was cancelled. */
const streamOf = (
  sizes: readonly number[],
): { readonly stream: ReadableStream<Uint8Array>; readonly cancelled: () => boolean } => {
  let index = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const size = sizes[index];
      index += 1;
      if (size === undefined) {
        controller.close();
      } else {
        controller.enqueue(new Uint8Array(size).fill(index));
      }
    },
    cancel: () => {
      cancelled = true;
    },
  });
  return { stream, cancelled: () => cancelled };
};

describe('readBounded', () => {
  it('reads a body of exactly the limit whole and in order', async () => {
    const read = await readBounded(streamOf([3, 2]).stream, 5);
    expect(read).toEqual({ kind: 'ok', bytes: new Uint8Array([1, 1, 1, 2, 2]) });
  });

  it('stops one byte past the limit, cancels the stream and counts the bytes read', async () => {
    const source = streamOf([3, 2, 1, 4]);
    const read = await readBounded(source.stream, 5);
    expect(read).toEqual({ kind: 'too-large', bytesRead: 6 });
    expect(source.cancelled()).toBe(true);
  });

  it('reads a null body as zero bytes', async () => {
    expect(await readBounded(null, 5)).toEqual({ kind: 'ok', bytes: new Uint8Array(0) });
  });

  it('rejects when the stream errors', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        controller.error(new Error('reset'));
      },
    });
    await expect(readBounded(stream, 5)).rejects.toThrow('reset');
  });
});

describe('userAgentOf', () => {
  it('names the product, the version and the contact as R2 sends them', () => {
    expect(userAgentOf({ version: '0.1.0', contact: 'user@example.com' })).toBe(
      'ExileWorkbench/0.1.0 (contact: user@example.com)',
    );
  });
});
