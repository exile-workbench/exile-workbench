// @layer unit. A plugin family restored under the window its plugin declares now (S48 R23, AC33): the earlier declaration gives way, its spend, gate and burns stay, the site's windows stay.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { acquireNow, advance, request, WALL_START_MS } from '../testing/fake-bank.ts';
import {
  FEED,
  feedOf,
  perSpan,
  rowsAfterGrants,
  rowsOf,
  rowsWith,
  savedRow,
  startOver,
  startWith,
  stopped,
  waitMs,
  warnings,
} from '../testing/saved-feed.ts';
import { createFamilyTable } from './families.ts';
import type { RawRows } from './types.ts';

describe('bank redeclared window', () => {
  it('a lower max takes the place of the saved one and the 3 requests granted before the restart still count', async () => {
    const rows = await rowsAfterGrants(perSpan(4, 10_000), 3);
    const h = await startOver(perSpan(2, 10_000), rows, { afterMs: 1000 });
    expect(feedOf(h)).toEqual([':2:10 used 3']);
    expect(waitMs(h)).toBe(9500);
  });

  it('a higher max takes the place of the saved one and opens only the slots it adds', async () => {
    const rows = await rowsAfterGrants(perSpan(2, 10_000), 2);
    const h = await startOver(perSpan(3, 10_000), rows, { afterMs: 1000 });
    expect(feedOf(h)).toEqual([':3:10 used 2']);
    expect((await acquireNow(h, request(FEED))).grant).toEqual({ kind: 'granted' });
    expect(waitMs(h)).toBe(9500);
  });

  it('a longer period holds each slot to its grant plus the new period', async () => {
    const rows = await rowsAfterGrants(perSpan(2, 10_000), 2);
    const h = await startOver(perSpan(2, 60_000), rows, { afterMs: 1000 });
    expect(feedOf(h)).toEqual([':2:60 used 2']);
    expect(waitMs(h)).toBe(59_500);
  });

  it('a longer period takes back the slots the shorter one had freed, over a restart between them too', async () => {
    const short = perSpan(2, 10_000);
    const between = await startOver(short, await rowsAfterGrants(short, 2), { afterMs: 15_000 });
    expect(feedOf(between)).toEqual([':2:10 used 0']);
    const h = await startOver(perSpan(2, 60_000), await stopped(between), { afterMs: 20_000 });
    expect(feedOf(h)).toEqual([':2:60 used 2']);
    expect(waitMs(h)).toBe(40_500);
  });

  it('a shorter period frees each slot at its grant plus the new period', async () => {
    const rows = await rowsAfterGrants(perSpan(2, 60_000), 2);
    const h = await startOver(perSpan(2, 10_000), rows, { afterMs: 1000 });
    expect(feedOf(h)).toEqual([':2:10 used 2']);
    expect(waitMs(h)).toBe(9500);
    await advance(h, 9500);
    expect(waitMs(h)).toBe(0);
  });

  it('an unnamed window redeclared as self moves its slots off the desync pad', async () => {
    const rows = await rowsAfterGrants(perSpan(2, 10_000), 2);
    const h = await startOver(perSpan(2, 10_000, 'self'), rows, { afterMs: 1000 });
    expect(feedOf(h)).toEqual(['self:2:10 used 2']);
    expect(waitMs(h)).toBe(9000);
  });

  it('the gate and the foreign burns stay, and the next save carries the new timeout', async () => {
    const gateUntilMs = WALL_START_MS + 300_000;
    const foreignBurns = [{ atMs: WALL_START_MS - 1000, requests: 2 }];
    const old = { ...perSpan(20, 60_000), releasesMs: [WALL_START_MS + 30_500] };
    const declared = { ...perSpan(7, 60_000), timeoutMs: 9000 };
    const h = await startOver(declared, rowsWith({ gateUntilMs, foreignBurns, windows: [old] }));
    expect(waitMs(h)).toBe(300_000);
    expect(savedRow(await stopped(h))).toMatchObject({
      families: [
        { gateUntilMs, foreignBurns, windows: [{ ...declared, releasesMs: old.releasesMs }] },
      ],
    });
  });

  it('a window the site taught stays as it is beside the one that gives way', async () => {
    const site = { ...perSpan(10, 300_000, 'Ip'), releasesMs: [WALL_START_MS + 200_000] };
    const old = { ...perSpan(20, 60_000), releasesMs: [WALL_START_MS + 30_500] };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ windows: [site, old] }));
    expect(feedOf(h)).toEqual([':7:60 used 1', 'Ip:10:300 used 1']);
  });

  it('windows the site taught in place of the declaration stay alone', async () => {
    const site = { ...perSpan(10, 300_000, 'Ip'), releasesMs: [WALL_START_MS + 200_000] };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ windows: [site] }));
    expect(feedOf(h)).toEqual(['Ip:10:300 used 1']);
  });

  it('a declaration under a rule the site may publish is kept beside the saved window of that rule, once, both counting the spend', async () => {
    const saved = { ...perSpan(20, 60_000, 'Ip'), releasesMs: [WALL_START_MS + 30_500] };
    const declared = perSpan(7, 60_000, 'Ip');
    const first = await startOver(declared, rowsWith({ windows: [saved] }));
    const both = ['Ip:7:60 used 1', 'Ip:20:60 used 1'];
    expect(feedOf(first)).toEqual(both);
    const second = await startOver(declared, await stopped(first));
    expect(feedOf(second)).toEqual(both);
  });

  it('a timeout the site may have taught is never shortened by a declaration of the same window', async () => {
    const saved = { ...perSpan(20, 60_000, 'Ip'), timeoutMs: 60_000, releasesMs: [] };
    const h = await startOver(perSpan(20, 60_000, 'Ip'), rowsWith({ windows: [saved] }));
    expect(savedRow(await stopped(h))).toMatchObject({
      families: [{ windows: [saved] }],
    });
  });

  it('at a late restore the earlier declaration gives way too and the gate set while the snapshot was unread stays', async () => {
    const old = { ...perSpan(20, 60_000), releasesMs: [WALL_START_MS + 30_500] };
    const h = await startOver(perSpan(7, 120_000), rowsWith({ windows: [old] }), {
      unreadFirst: true,
    });
    h.bank.observe(
      {
        identity: 'own',
        family: FEED,
        spender: 'outside',
        status: 429,
        headers: { 'Retry-After': '600' },
      },
      { origin: 'other-tool' },
    );
    await advance(h, 5000);
    expect(h.persistence.unread()).toBe(false);
    expect(feedOf(h)).toEqual([':7:120 used 1']);
    expect(h.bank.status().families[FEED]?.gatedMs).toBe(595_000);
    await advance(h, 85_499);
    expect(feedOf(h)).toEqual([':7:120 used 1']);
    await advance(h, 1);
    expect(feedOf(h)).toEqual([':7:120 used 0']);
  });

  it('the same declaration again leaves the saved row as it was', async () => {
    const window = perSpan(2, 10_000);
    const rows = await rowsAfterGrants(window, 2);
    const h = await startOver(window, rows);
    expect(await stopped(h)).toEqual(rows);
  });

  it('a slot stays in the row for 6 h past its release and leaves it at the first start after', async () => {
    const window = perSpan(1, 10_000);
    const rows = await rowsAfterGrants(window, 1);
    const releasesMs = [WALL_START_MS + 10_500];
    const before = await startOver(window, rows, { afterMs: 21_610_499 });
    expect(savedRow(await stopped(before))).toMatchObject({
      families: [{ windows: [{ releasesMs }] }],
    });
    const after = await startOver(window, rows, { afterMs: 21_610_500 });
    expect(savedRow(await stopped(after))).toMatchObject({
      families: [{ windows: [{ releasesMs: [] }] }],
    });
  });

  it('a 6 h window declared again after an hour under a 10 s one still counts its first grants', async () => {
    const long = perSpan(2, 21_600_000);
    const short = perSpan(2, 10_000);
    const rows = await rowsAfterGrants(long, 2);
    const second = await startOver(short, rows, { afterMs: 60_000 });
    const third = await startOver(short, await stopped(second), { afterMs: 3_700_000 });
    const h = await startOver(long, await stopped(third), { afterMs: 3_800_000 });
    expect(feedOf(h)).toEqual([':2:21600 used 2']);
    expect(waitMs(h)).toBe(17_800_500);
  });

  it('two saved windows that give way count the larger spend, neither the first one alone nor the sum', async () => {
    const one = { ...perSpan(20, 60_000), releasesMs: [WALL_START_MS + 30_500] };
    const two = {
      ...perSpan(5, 10_000, 'self'),
      releasesMs: [WALL_START_MS + 8000, WALL_START_MS + 9000],
    };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ windows: [one, two] }));
    expect(feedOf(h)).toEqual([':7:60 used 2']);
  });

  it('a declared window the row already holds keeps its own spend, not that of another window of its rule', async () => {
    const same = { ...perSpan(7, 60_000, 'Ip'), releasesMs: [WALL_START_MS + 30_500] };
    const other = {
      ...perSpan(20, 300_000, 'Ip'),
      releasesMs: [WALL_START_MS + 280_000, WALL_START_MS + 285_000, WALL_START_MS + 290_000],
    };
    const h = await startOver(perSpan(7, 60_000, 'Ip'), rowsWith({ windows: [other, same] }));
    expect(feedOf(h)).toEqual(['Ip:7:60 used 1', 'Ip:20:300 used 3']);
  });

  it('a declaration the saved windows of other rules keep out is told once, an applied one never', async () => {
    const saved = perSpan(20, 60_000, 'Ip');
    const declared = perSpan(7, 60_000);
    const out = await startOver(declared, rowsWith({ windows: [{ ...saved, releasesMs: [] }] }));
    expect(warnings(out)).toEqual([
      {
        event: 'restore-declaration-not-applied',
        identity: 'own',
        family: FEED,
        saved: [saved],
        declared,
      },
    ]);
    const old = { ...perSpan(20, 60_000), releasesMs: [] };
    expect(warnings(await startOver(declared, rowsWith({ windows: [old] })))).toEqual([]);
  });

  it('at a late restore windows the site taught stay alone, no declared window beside them', async () => {
    const site = { ...perSpan(10, 300_000, 'Ip'), releasesMs: [] };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ windows: [site] }), {
      unreadFirst: true,
    });
    h.bank.observe(
      { identity: 'own', family: FEED, spender: 'outside', status: 429, headers: {} },
      { origin: 'other-tool' },
    );
    await advance(h, 5000);
    expect(feedOf(h)).toEqual(['Ip:10:300 used 0']);
  });

  it('a saved row with no window is malformed and the family starts on the declared window', async () => {
    const h = await startOver(perSpan(7, 60_000), rowsWith({ windows: [] }));
    expect(h.bank.status().families[FEED]?.windows).toHaveLength(1);
    expect(feedOf(h)).toEqual([':7:60 used 0']);
    expect(h.log.lines.map((l) => l.fields['event'])).toEqual(['restore-malformed-family']);
  });

  it('a built-in family drops its passed releases at the restore', async () => {
    const saved = { ...perSpan(9, 60_000, 'self'), releasesMs: [WALL_START_MS - 1000] };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ name: 'ninja', windows: [saved] }));
    expect(savedRow(await stopped(h))).toMatchObject({
      families: [{ windows: [{ ...saved, releasesMs: [] }] }],
    });
  });

  it('over hours of random restarts and redeclarations no period of the window declared at a grant holds more than its max', async () => {
    const starts = fc.array(
      fc.record({
        max: fc.integer({ min: 1, max: 4 }),
        periodMs: fc.constantFrom(10_000, 60_000, 600_000, 3_600_000, 21_600_000),
        rule: fc.constantFrom('', 'self'),
        asks: fc.array(fc.integer({ min: 0, max: 1_200_000 }), { maxLength: 8 }),
        downMs: fc.integer({ min: 0, max: 3_600_000 }),
        crashed: fc.boolean(),
        late: fc.boolean(),
        declared: fc.constantFrom('before the load', 'after it', 'after a status'),
      }),
      { minLength: 2, maxLength: 10 },
    );
    await fc.assert(
      fc.asyncProperty(starts, async (plan) => {
        const grants: number[] = [];
        let rows: RawRows = { snapshots: {}, histories: {}, incidents: {} };
        let afterMs = 0;
        for (const { asks, downMs, crashed, late, declared, ...spec } of plan) {
          const opts = late ? ({ afterMs, unreadFirst: true } as const) : { afterMs };
          const { max, periodMs } = spec;
          const window = perSpan(max, periodMs, spec.rule);
          const families = createFamilyTable();
          if (declared === 'before the load') {
            families.declare(FEED, window);
          }
          const h = await startWith(families, rows, opts);
          await advance(h, 5000);
          if (declared === 'after a status') {
            h.bank.status();
          }
          families.declare(FEED, window);
          for (const gapMs of asks) {
            await advance(h, gapMs);
            if (waitMs(h) === 0) {
              expect((await acquireNow(h, request(FEED))).grant).toEqual({ kind: 'granted' });
              const at = h.clock.wall.now();
              grants.push(at);
              expect(grants.filter((g) => g > at - periodMs).length).toBeLessThanOrEqual(max);
            }
          }
          afterMs = h.clock.wall.now() - WALL_START_MS + downMs;
          // A crash leaves the row of the last grant, or the one the process started on.
          const own = h.store.calls.findLast((c) => c.row.kind === 'snapshot')?.json;
          if (!crashed) {
            rows = await stopped(h);
          } else if (own !== undefined) {
            rows = rowsOf(own);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('a built-in family keeps its saved self window whatever its seed says', async () => {
    const saved = { ...perSpan(9, 60_000, 'self'), releasesMs: [] };
    const h = await startOver(perSpan(7, 60_000), rowsWith({ name: 'ninja', windows: [saved] }));
    expect(h.bank.status().families.ninja?.windows).toMatchObject([
      { rule: 'self', max: 9, periodSec: 60 },
    ]);
  });
});
