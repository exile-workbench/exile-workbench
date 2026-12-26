// @layer unit. Restore (R23, R33): rejected rows, the clamps, malformed windows and incidents (AC41-AC44), the wall-step bound.
import { describe, expect, it } from 'vitest';
import { createFakeLog } from '../testing/fake-log.ts';
import { restore, type RestoreRows } from './restore.ts';

const WALL = 1_700_000_000_000;
const MONO = 1000;
const DAY = 86_400_000;
const HOUR = 3_600_000;

const rows = (over: Partial<RestoreRows>): RestoreRows => ({
  identity: 'own',
  account: 'acc',
  snapshot: null,
  history: null,
  incidents: null,
  ...over,
});

const family = (name: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name,
  gateUntilMs: 0,
  windows: [{ rule: 'Ip', max: 8, periodMs: 10_000, timeoutMs: 60_000, releasesMs: [WALL + 2000] }],
  foreignBurns: [],
  ...over,
});

const snapshotText = (families: readonly unknown[], over: Record<string, unknown> = {}): string =>
  JSON.stringify({ v: 1, savedAtMs: WALL - 60_000, families, backgroundSearchesMs: [], ...over });

const warnings = (log: ReturnType<typeof createFakeLog>): readonly unknown[] =>
  log.lines.filter((l) => l.level === 'warn').map((l) => l.fields);

describe('restore', () => {
  it('garbage, a version 2 row and the old service budget_snapshot format cold-start with one warning and copy the row to the rejected key before the first save', () => {
    const oldService = JSON.stringify({
      v: 5,
      families: [family('search')],
      backgroundSearchesMs: [WALL - 1000],
    });
    for (const text of ['{not json', snapshotText([family('search')], { v: 2 }), oldService]) {
      const log = createFakeLog();
      const restored = restore(rows({ snapshot: text }), { monoNow: MONO, wallNow: WALL, log });
      expect(restored.families.size).toBe(0);
      expect(restored.backgroundSearchesMs).toEqual([
        MONO,
        MONO,
        MONO,
        MONO,
        MONO,
        MONO,
        MONO,
        MONO,
      ]);
      expect(restored.rejectedCopies).toEqual([
        { row: { kind: 'rejected', id: 'own' }, json: text },
      ]);
      expect(warnings(log)).toHaveLength(1);
      expect(warnings(log)[0]).toMatchObject({ event: 'restore-rejected', identity: 'own' });
    }
  });

  it('a gate 3 days ahead, a release and a background search 1 day ahead, unsorted releases and a future foreign burn are trimmed to now + 21600000 ms, now + period + 500 ms, now, sorted and skipped', () => {
    const log = createFakeLog();
    const text = snapshotText(
      [
        family('search', {
          gateUntilMs: WALL + 3 * DAY,
          windows: [
            {
              rule: 'Ip',
              max: 8,
              periodMs: 10_000,
              timeoutMs: 60_000,
              releasesMs: [WALL + 5000, WALL + 2000, WALL + DAY],
            },
          ],
          foreignBurns: [
            { atMs: WALL + 1000, requests: 4 },
            { atMs: WALL - 1000, requests: 3 },
          ],
        }),
      ],
      { backgroundSearchesMs: [WALL + DAY, WALL - 5000] },
    );
    const restored = restore(rows({ snapshot: text }), { monoNow: MONO, wallNow: WALL, log });
    expect(restored.families.get('search')).toEqual({
      gateUntilMs: MONO + 21_600_000,
      windows: [
        {
          rule: 'Ip',
          max: 8,
          periodMs: 10_000,
          timeoutMs: 60_000,
          releasesMs: [MONO + 2000, MONO + 5000, MONO + 10_500],
        },
      ],
      foreignBurns: [{ atMs: MONO - 1000, requests: 3 }],
    });
    expect(restored.backgroundSearchesMs).toEqual([MONO - 5000, MONO]);
    expect(warnings(log)).toEqual([
      {
        event: 'restore-gate-clamp',
        identity: 'own',
        family: 'search',
        appliedMs: 21_600_000,
        askedMs: 3 * DAY,
      },
    ]);
  });

  it('a window without periodMs seeds its family per R7 with one warning naming it and the other families restore', () => {
    const log = createFakeLog();
    const text = snapshotText([
      family('search', { windows: [{ rule: 'Ip', max: 8, timeoutMs: 60_000, releasesMs: [] }] }),
      family('fetch'),
    ]);
    const restored = restore(rows({ snapshot: text }), { monoNow: MONO, wallNow: WALL, log });
    expect([...restored.families.keys()]).toEqual(['fetch']);
    expect(restored.backgroundSearchesMs).toEqual([]);
    expect(restored.rejectedCopies).toEqual([]);
    expect(warnings(log)).toHaveLength(1);
    expect(warnings(log)[0]).toMatchObject({ event: 'restore-malformed-family', family: 'search' });
  });

  it('a window whose max is 0, negative or not whole seeds its family per R7 with one warning', () => {
    for (const max of [0, -3, 2.5]) {
      const log = createFakeLog();
      const text = snapshotText([
        family('search', {
          windows: [{ rule: 'Ip', max, periodMs: 10_000, timeoutMs: 60_000, releasesMs: [] }],
        }),
        family('fetch'),
      ]);
      const restored = restore(rows({ snapshot: text }), { monoNow: MONO, wallNow: WALL, log });
      expect([...restored.families.keys()]).toEqual(['fetch']);
      expect(warnings(log)).toHaveLength(1);
      expect(warnings(log)[0]).toMatchObject({
        event: 'restore-malformed-family',
        family: 'search',
      });
    }
  });

  it('an incident row without tsMs restores an empty ring with one warning', () => {
    const log = createFakeLog();
    const good = {
      tsMs: WALL - 1000,
      kind: '429',
      family: 'search',
      origin: 'own',
      gateSec: 60,
      strikes: 1,
      traceId: 't1',
    };
    const noTs = Object.fromEntries(Object.entries(good).filter(([key]) => key !== 'tsMs'));
    const restored = restore(rows({ incidents: JSON.stringify([good, noTs]) }), {
      monoNow: MONO,
      wallNow: WALL,
      log,
    });
    expect(restored.incidents).toEqual([]);
    expect(warnings(log)).toEqual([{ event: 'restore-incidents-unreadable', identity: 'own' }]);
  });

  it('an unknown family and a history family in the snapshot are skipped, an absent row seeds the ceiling open', () => {
    const log = createFakeLog();
    const text = snapshotText([family('not-a-family'), family('history'), family('fetch')]);
    const restored = restore(rows({ snapshot: text }), { monoNow: MONO, wallNow: WALL, log });
    expect([...restored.families.keys()]).toEqual(['fetch']);
    expect(warnings(log)).toEqual([]);
    const empty = restore(rows({}), { monoNow: MONO, wallNow: WALL, log });
    expect(empty.families.size).toBe(0);
    expect(empty.backgroundSearchesMs).toEqual([]);
  });

  it('a rejected history row cold-starts that family with one warning and is copied under history:<account>', () => {
    const log = createFakeLog();
    const text = JSON.stringify({ v: 2, savedAtMs: WALL, family: family('history') });
    const restored = restore(rows({ history: text }), { monoNow: MONO, wallNow: WALL, log });
    expect(restored.history).toBeNull();
    expect(restored.rejectedCopies).toEqual([
      { row: { kind: 'rejected', id: 'history:acc' }, json: text },
    ]);
    expect(warnings(log)).toHaveLength(1);
  });

  it('after a 2 h backward wall step a release is clamped to now + (instant - savedAt), spans to 30 days', () => {
    const log = createFakeLog();
    const text = JSON.stringify({
      v: 1,
      savedAtMs: WALL,
      families: [
        family('search', {
          windows: [
            { rule: 'Ip', max: 8, periodMs: 10_000, timeoutMs: 60_000, releasesMs: [WALL + 1000] },
            { rule: 'Ip', max: 8, periodMs: 99 * DAY, timeoutMs: -5, releasesMs: [] },
          ],
        }),
      ],
      backgroundSearchesMs: [],
    });
    const restored = restore(rows({ snapshot: text }), {
      monoNow: MONO,
      wallNow: WALL - 2 * HOUR,
      log,
    });
    const windows = restored.families.get('search')?.windows;
    expect(windows?.[0]?.releasesMs).toEqual([MONO + 1000]);
    expect(windows?.[1]).toMatchObject({ periodMs: 30 * DAY, timeoutMs: 0 });
  });
});
