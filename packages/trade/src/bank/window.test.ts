// @layer unit. The window model: AC6 the window identity (R4), AC9 the two-step hold and settle with its release stamp (R6).
import { describe, expect, it } from 'vitest';
import type { ParsedRate } from './headers.ts';
import { resync } from './resync.ts';
import { createWindow, sameWindow } from './window.ts';

const answer = (windows: ParsedRate['windows']): ParsedRate => ({
  windows,
  retryAfterMs: 0,
  restrictionMs: 0,
  aboutPacing: true,
});

describe('window', () => {
  it('rules Ip and Account both publishing 5:10 are two windows', () => {
    const published = answer([
      { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000, used: 0 },
      { rule: 'Account', max: 5, periodMs: 10000, timeoutMs: 60000, used: 0 },
    ]);

    const first = resync([], published, 1000);
    const second = resync(first.windows, published, 1000);

    expect(first.windows.map((w) => w.rule)).toEqual(['Ip', 'Account']);
    expect(first.created).toBe(2);
    expect(second.windows).toHaveLength(2);
    expect(second.destroyed).toBe(0);
    expect(second.created).toBe(0);
    expect(
      sameWindow(
        { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 },
        { rule: 'Account', max: 5, periodMs: 10000, timeoutMs: 60000 },
      ),
    ).toBe(false);
    expect(
      sameWindow(
        { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 },
        { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 300000 },
      ),
    ).toBe(true);
  });

  it('a slot granted at t and settled at t+5 on a published 10 s window is held at t+10504 and free at t+10505, and on a self window free at t+5+period', () => {
    const t = 1000;
    const published = createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 });
    const own = createWindow({ rule: 'self', max: 4, periodMs: 60000, timeoutMs: 60000 });

    const publishedSlot = published.hold();
    const ownSlot = own.hold();

    expect(published.live(t + 100000)).toBe(1);
    published.settle(publishedSlot, t + 5);
    own.settle(ownSlot, t + 5);

    expect(published.releases()).toEqual([t + 10505]);
    expect(published.live(t + 10504)).toBe(1);
    expect(published.live(t + 10505)).toBe(0);
    expect(own.live(t + 5 + 60000 - 1)).toBe(1);
    expect(own.live(t + 5 + 60000)).toBe(0);
  });

  it('keeps releases ascending when passes settle out of order and ignores a second settle of one slot', () => {
    const w = createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 });
    const early = w.hold();
    const late = w.hold();
    w.push(2000);

    w.settle(late, 3000);
    w.settle(early, 1000);
    w.settle(early, 9000);

    expect(w.releases()).toEqual([11500, 12500, 13500]);
    expect(w.pending()).toBe(0);
    expect(w.live(11500)).toBe(2);
  });

  it('prune drops releases at or before now and keeps held slots', () => {
    const w = createWindow(
      { rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 },
      [12000, 10500, 11000],
    );
    w.hold();

    w.prune(11000);

    expect(w.releases()).toEqual([12000]);
    expect(w.live(11000)).toBe(2);
  });

  it('free drops a held slot and ignores a settled or unknown one', () => {
    const w = createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 });
    const other = createWindow({ rule: 'Ip', max: 5, periodMs: 10000, timeoutMs: 60000 });
    const refused = w.hold();
    const sent = w.hold();
    w.settle(sent, 1000);

    w.free(refused);
    w.free(sent);
    w.free(other.hold());

    expect(w.pending()).toBe(0);
    expect(w.releases()).toEqual([11500]);
    expect(w.live(1000)).toBe(1);
  });
});
