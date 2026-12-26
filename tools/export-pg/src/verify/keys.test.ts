// @layer unit. S11 R18, AC19: equal key sets give equal stats, a missing key and a newer line change them as the spec says.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyText, statsOf, type KeyedRow } from './keys.ts';

const row = (id: number, time: number, exportedAt = 1): KeyedRow => ({
  key: [id],
  time,
  exportedAt,
  order: id,
});

describe('keys', () => {
  it('equal key sets give equal count, min, max and keysSha256, one missing key changes count and keysSha256, and of two lines of one key the newer exportedAt is the one compared', () => {
    const source = statsOf([row(1, 100), row(2, 50), row(10, 300)]);
    const target = statsOf([row(10, 300, 5), row(2, 50, 5), row(1, 100, 5)]);
    expect(target).toStrictEqual(source);
    expect(source).toMatchObject({ count: 3, minTime: 50, maxTime: 300 });
    // Keys sort by UTF-8 bytes: "0" (0x30) < "]" (0x5d), so "[10]" < "[1]" < "[2]".
    const sorted = ['[10]', '[1]', '[2]'].join('\n');
    expect(source.keysSha256).toBe(createHash('sha256').update(sorted).digest('hex'));

    const missing = statsOf([row(1, 100), row(10, 300)]);
    expect(missing.count).not.toBe(source.count);
    expect(missing.keysSha256).not.toBe(source.keysSha256);

    const versions = statsOf([
      { key: ['L', 'a'], time: 900, exportedAt: 2, order: 0 },
      { key: ['L', 'a'], time: 100, exportedAt: 1, order: 5 },
    ]);
    expect(versions).toMatchObject({ count: 1, minTime: 900, maxTime: 900 });
    const sameRun = statsOf([
      { key: ['L', 'a'], time: 100, exportedAt: 2, order: 0 },
      { key: ['L', 'a'], time: 700, exportedAt: 2, order: 1 },
    ]);
    expect(sameRun.maxTime).toBe(700);
    expect(statsOf([]).keysSha256).toBe(createHash('sha256').update('').digest('hex'));
    expect(keyText(['L', 1, null])).toBe('["L",1,null]');
  });
});
