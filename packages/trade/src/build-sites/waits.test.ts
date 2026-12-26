// @layer unit. S43 R20, R21, AC65: the wait after a 429 over restarts, clock steps, broken headers and a store that fails.
import { describe, expect, it } from 'vitest';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createWaits, type Waits, type WaitsMeta } from './waits.ts';

const HOST = 'pobb.in';
const KEY = 'build_site_wait:pobb.in';
const DAY_MS = 86_400_000;
const WALL_MS = Date.UTC(2026, 11, 14, 5, 0, 0);

type FakeMeta = { readonly meta: WaitsMeta; readonly rows: Map<string, string> };

const fakeMeta = (): FakeMeta => {
  const rows = new Map<string, string>();
  return {
    rows,
    meta: {
      get: (key) => ({ ok: true, value: rows.get(key) ?? null }),
      putDurable: async (key, value) => {
        rows.set(key, value);
        await Promise.resolve();
      },
    },
  };
};

/** The daemon started again `offMs` later: a new monotonic clock, the wall clock moved on. */
const restarted = (
  meta: WaitsMeta,
  wallMs: number,
): { readonly clock: FakeClock; readonly waits: Waits } => {
  const clock = createFakeClock({ wallMs });
  return { clock, waits: createWaits({ meta, clock }) };
};

describe('a wait after 429', () => {
  it('holds over a restart and is never longer than its own length', async () => {
    const { meta, rows } = fakeMeta();
    const first = restarted(meta, WALL_MS);
    expect(first.waits.leftMs(HOST)).toBe(0);
    await first.waits.start(HOST, { 'retry-after': '300' });
    expect(first.waits.leftMs(HOST)).toBe(300_000);
    expect(first.waits.leftMs('pastebin.com')).toBe(0);
    expect([...rows.keys()]).toEqual([KEY]);

    const second = restarted(meta, WALL_MS + 100_000);
    expect(second.waits.leftMs(HOST)).toBe(200_000);
    second.clock.advance(199_999);
    expect(second.waits.leftMs(HOST)).toBe(1);
    second.clock.advance(1);
    expect(second.waits.leftMs(HOST)).toBe(0);

    // The wall clock stepped 40 days back before the start: the stored end is far, the wait is its own length.
    const stepped = restarted(meta, WALL_MS - 40 * DAY_MS);
    expect(stepped.waits.leftMs(HOST)).toBe(300_000);
    stepped.clock.advance(300_000);
    expect(stepped.waits.leftMs(HOST)).toBe(0);

    expect(restarted(meta, WALL_MS + 300_000).waits.leftMs(HOST)).toBe(0);
  });

  it('is not moved by a wall clock that steps while the daemon runs', async () => {
    const { clock, waits } = restarted(fakeMeta().meta, WALL_MS);
    await waits.start(HOST, { 'retry-after': '300' });
    clock.stepWall(40 * DAY_MS);
    expect(waits.leftMs(HOST)).toBe(300_000);
    clock.stepWall(-80 * DAY_MS);
    expect(waits.leftMs(HOST)).toBe(300_000);
  });

  it.each([
    { raw: '120', ms: 120_000 },
    { raw: String(3 * 86_400), ms: 3 * DAY_MS },
    { raw: 'Mon, 14 Dec 2026 05:10:00 GMT', ms: 600_000 },
    // Longer than 30 days is cut to 30 days.
    { raw: '99999999', ms: 30 * DAY_MS },
    { raw: 'Mon, 14 Dec 2126 05:10:00 GMT', ms: 30 * DAY_MS },
    // None that can be read: 60 s.
    { raw: undefined, ms: 60_000 },
    { raw: '', ms: 60_000 },
    { raw: '0', ms: 60_000 },
    { raw: '-5', ms: 60_000 },
    { raw: '1.5', ms: 60_000 },
    { raw: '1e9', ms: 60_000 },
    { raw: '9'.repeat(400), ms: 60_000 },
    { raw: 'soon', ms: 60_000 },
    { raw: 'Mon, 14 Dec 2026 04:00:00 GMT', ms: 60_000 },
    { raw: 'Mon, 99 Dec 2026 05:10:00 GMT', ms: 60_000 },
    { raw: '2099', ms: 2_099_000 },
  ])('with the Retry-After $raw lasts $ms ms, now and after a restart', async ({ raw, ms }) => {
    const { meta } = fakeMeta();
    const { waits } = restarted(meta, WALL_MS);
    const started = await waits.start(HOST, raw === undefined ? {} : { 'retry-after': raw });
    expect(started).toEqual({ waitMs: ms, isStored: true });
    expect(waits.leftMs(HOST)).toBe(ms);
    expect(restarted(meta, WALL_MS).waits.leftMs(HOST)).toBe(ms);
  });

  it.each(['', '{', '{}', '[]', '{"endsAt":1,"lengthMs":-1}', '{"endsAt":1e300,"lengthMs":1e300}'])(
    'stored as %j, which cannot be read, counts as 60 s once',
    (text) => {
      const { meta, rows } = fakeMeta();
      rows.set(KEY, text);
      const { clock, waits } = restarted(meta, WALL_MS);
      expect(waits.leftMs(HOST)).toBe(60_000);
      clock.advance(60_000);
      expect(waits.leftMs(HOST)).toBe(0);
    },
  );

  it('holds in this run when the store fails, and says that it is not stored', async () => {
    const meta: WaitsMeta = {
      get: () => ({ ok: false, error: 'store.read' }),
      putDurable: async () => {
        await Promise.reject(new Error('store.write'));
      },
    };
    const { clock, waits } = restarted(meta, WALL_MS);
    expect(waits.leftMs(HOST)).toBe(60_000);
    clock.advance(60_000);
    const started = await waits.start(HOST, { 'retry-after': '300' });
    expect(started).toEqual({ waitMs: 300_000, isStored: false });
    expect(waits.leftMs(HOST)).toBe(300_000);
  });
});
