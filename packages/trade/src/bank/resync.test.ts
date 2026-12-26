// @layer unit. Resync of a family's windows to an answer's headers (R5): AC7 the delta rule and its idempotence, AC8 the cold seed's first header set.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ParsedRate, ParsedWindow } from './headers.ts';
import { resync } from './resync.ts';
import { createWindow, type LimitWindow } from './window.ts';

const answer = (windows: readonly ParsedWindow[]): ParsedRate => ({
  windows,
  retryAfterMs: 0,
  restrictionMs: 0,
  aboutPacing: true,
});

const ipFiveTen = (used: number): ParsedWindow => ({
  rule: 'Ip',
  max: 5,
  periodMs: 10000,
  timeoutMs: 60000,
  used,
});

const snapshot = (windows: readonly LimitWindow[]): readonly (readonly number[])[] =>
  windows.map((w) => [...w.releases(), w.pending()]);

describe('resync', () => {
  it('more used than granted burns the difference capped at max, fewer keeps the own count, and the same answer twice at one instant changes nothing', () => {
    const now = 20000;
    const own = createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 });
    own.settle(own.hold(), now - 100);
    own.hold();

    const more = resync([own], answer([ipFiveTen(3)]), now);
    expect(more.requests).toBe(1);
    expect(more.burned).toBe(1);
    expect(own.live(now)).toBe(3);
    expect(own.releases()).toEqual([now - 100 + 10500, now + 10500]);

    const capped = resync(more.windows, answer([ipFiveTen(9)]), now);
    expect(capped.requests).toBe(2);
    expect(own.live(now)).toBe(5);

    const fewer = resync(capped.windows, answer([ipFiveTen(0)]), now);
    expect(fewer.requests).toBe(0);
    expect(own.live(now)).toBe(5);

    const before = snapshot(fewer.windows);
    const again = resync(fewer.windows, answer([ipFiveTen(9)]), now);
    expect(again).toEqual({
      windows: fewer.windows,
      destroyed: 0,
      created: 0,
      burned: 0,
      requests: 0,
    });
    expect(snapshot(again.windows)).toEqual(before);
  });

  it('a cold family meeting state 5 on four Ip rows gets four windows with 5 releases each and one foreign burn of 5', () => {
    const now = 7000;
    const seed = createWindow({ rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 });
    const rows: readonly ParsedWindow[] = [
      { rule: 'Ip', max: 8, periodMs: 10000, timeoutMs: 60000, used: 5 },
      { rule: 'Ip', max: 15, periodMs: 60000, timeoutMs: 300000, used: 5 },
      { rule: 'Ip', max: 60, periodMs: 300000, timeoutMs: 1800000, used: 5 },
      { rule: 'Ip', max: 600, periodMs: 10800000, timeoutMs: 3600000, used: 5 },
    ];

    const result = resync([seed], answer(rows), now);

    expect(result.destroyed).toBe(1);
    expect(result.created).toBe(4);
    expect(result.requests).toBe(5);
    expect(result.burned).toBe(20);
    expect(result.windows.map((w) => [w.max, w.periodMs, w.timeoutMs])).toEqual(
      rows.map((r) => [r.max, r.periodMs, r.timeoutMs]),
    );
    for (const w of result.windows) {
      expect(w.releases()).toEqual(Array.from({ length: 5 }, () => now + w.periodMs + 500));
    }
  });

  it('an answer that publishes no window returns the windows unchanged', () => {
    const seed = createWindow({ rule: 'self', max: 4, periodMs: 60000, timeoutMs: 60000 });

    const result = resync([seed], answer([]), 1000);

    expect(result).toEqual({ windows: [seed], destroyed: 0, created: 0, burned: 0, requests: 0 });
  });

  it('property: a second resync of one answer at one instant changes nothing and never pushes a window past max', () => {
    const row = fc.record({
      rule: fc.constantFrom('Ip', 'Account'),
      max: fc.integer({ min: 0, max: 8 }),
      periodMs: fc.constantFrom(5000, 10000),
      timeoutMs: fc.constantFrom(60000, 120000),
      used: fc.integer({ min: -2, max: 12 }),
    });
    fc.assert(
      fc.property(
        fc.array(row, { maxLength: 4 }),
        fc.array(row, { maxLength: 4 }),
        fc.integer({ min: 0, max: 3 }),
        (firstRows, secondRows, holds) => {
          const now = 50000;
          const start = resync([], answer(firstRows), now - 1000).windows;
          const held = start.map((w) =>
            Array.from({ length: Math.min(holds, w.max) }, () => w.hold()),
          );
          held.forEach((slots, i) => {
            const first = slots[0];
            const w = start[i];
            if (first !== undefined && w !== undefined) {
              w.settle(first, now - 500);
            }
          });
          const liveBefore = new Map(start.map((w) => [w, w.live(now)]));
          const once = resync(start, answer(secondRows), now);
          const before = snapshot(once.windows);
          const twice = resync(once.windows, answer(secondRows), now);
          expect(twice.burned).toBe(0);
          expect(twice.requests).toBe(0);
          expect(twice.destroyed).toBe(0);
          expect(twice.created).toBe(0);
          expect(snapshot(twice.windows)).toEqual(before);
          for (const w of twice.windows) {
            expect(w.live(now)).toBeLessThanOrEqual(Math.max(w.max, liveBefore.get(w) ?? 0));
          }
        },
      ),
      { seed: 7, numRuns: 200 },
    );
  });
});
