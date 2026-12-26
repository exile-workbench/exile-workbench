// @layer unit. The saved rows (R22, R33): wall encoding of the monotonic state and its round trip through restore.
import type { Family } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeLog } from '../testing/fake-log.ts';
import { restore } from './restore.ts';
import { encodeSnapshot, type BankStateV, type FamilyState } from './snapshot.ts';

const WALL = 1_700_000_000_000;
const MONO = 50_000;

const search = (): FamilyState => ({
  gateUntilMs: MONO + 60_000,
  windows: [
    {
      rule: 'Ip',
      max: 8,
      periodMs: 10_000,
      timeoutMs: 60_000,
      releasesMs: [MONO + 2000, MONO + 7000],
    },
    { rule: 'self', max: 5, periodMs: 10_000, timeoutMs: 0, releasesMs: [MONO + 9000] },
  ],
  foreignBurns: [{ atMs: MONO - 1000, requests: 3 }],
});

const state = (): BankStateV => ({
  families: new Map<Family, FamilyState>([
    ['search', search()],
    ['fetch', { gateUntilMs: 0, windows: [], foreignBurns: [] }],
  ]),
  history: {
    account: 'acc',
    family: {
      gateUntilMs: 0,
      windows: [
        { rule: 'Account', max: 1, periodMs: 5000, timeoutMs: 5000, releasesMs: [MONO + 4000] },
      ],
      foreignBurns: [],
    },
  },
  backgroundSearchesMs: [MONO - 600_000, MONO - 5000],
  incidents: [
    {
      atMs: MONO - 2000,
      kind: '429',
      family: 'search',
      origin: 'own',
      gateSec: 60,
      strikes: 1,
      traceId: 't1',
    },
  ],
});

describe('snapshot', () => {
  it('encodes wall instants, families sorted by name, no gate as 0, the history row apart', () => {
    const rows = encodeSnapshot(state(), WALL, MONO);
    expect(rows.snapshot.v).toBe(1);
    expect(rows.snapshot.savedAtMs).toBe(WALL);
    expect(rows.snapshot.families.map((f) => f.name)).toEqual(['fetch', 'search']);
    expect(rows.snapshot.families[1]?.gateUntilMs).toBe(WALL + 60_000);
    expect(rows.snapshot.families[0]?.gateUntilMs).toBe(0);
    expect(rows.snapshot.families[1]?.windows[0]?.releasesMs).toEqual([WALL + 2000, WALL + 7000]);
    expect(rows.snapshot.backgroundSearchesMs).toEqual([WALL - 600_000, WALL - 5000]);
    expect(rows.histories).toEqual([
      {
        v: 1,
        savedAtMs: WALL,
        family: {
          name: 'history',
          gateUntilMs: 0,
          windows: [
            { rule: 'Account', max: 1, periodMs: 5000, timeoutMs: 5000, releasesMs: [WALL + 4000] },
          ],
          foreignBurns: [],
        },
      },
    ]);
    expect(rows.incidents).toEqual([
      {
        tsMs: WALL - 2000,
        kind: '429',
        family: 'search',
        origin: 'own',
        gateSec: 60,
        strikes: 1,
        traceId: 't1',
      },
    ]);
  });

  it('equal state encodes to equal bytes at a later instant on steady clocks', () => {
    const a = JSON.stringify(encodeSnapshot(state(), WALL, MONO).snapshot.families);
    const b = JSON.stringify(encodeSnapshot(state(), WALL + 1000, MONO + 1000).snapshot.families);
    expect(b).toBe(a);
  });

  it('rows saved and restored by a new process 1000 ms later equal the saved state at the new instant', () => {
    const rows = encodeSnapshot(state(), WALL, MONO);
    const log = createFakeLog();
    // A new process: its monotonic clock restarted at 0, the wall moved on 1000 ms.
    const shift = -MONO;
    const restored = restore(
      {
        identity: 'own',
        account: 'acc',
        snapshot: JSON.stringify(rows.snapshot),
        history: JSON.stringify(rows.histories[0]),
        incidents: JSON.stringify(rows.incidents),
      },
      { monoNow: 1000 + MONO + shift, wallNow: WALL + 1000, log },
    );
    const at = (ms: number): number => ms + shift;
    expect(restored.families.get('search')).toEqual({
      gateUntilMs: at(MONO + 60_000),
      windows: [
        {
          rule: 'Ip',
          max: 8,
          periodMs: 10_000,
          timeoutMs: 60_000,
          releasesMs: [at(MONO + 2000), at(MONO + 7000)],
        },
        { rule: 'self', max: 5, periodMs: 10_000, timeoutMs: 0, releasesMs: [at(MONO + 9000)] },
      ],
      foreignBurns: [{ atMs: at(MONO - 1000), requests: 3 }],
    });
    expect(restored.families.get('fetch')).toEqual({
      gateUntilMs: 0,
      windows: [],
      foreignBurns: [],
    });
    expect(restored.history?.windows[0]?.releasesMs).toEqual([at(MONO + 4000)]);
    expect(restored.backgroundSearchesMs).toEqual([at(MONO - 600_000), at(MONO - 5000)]);
    expect(restored.incidents).toEqual([{ ...state().incidents[0], atMs: at(MONO - 2000) }]);
    expect(restored.rejectedCopies).toEqual([]);
    expect(log.lines).toEqual([]);
  });
});
