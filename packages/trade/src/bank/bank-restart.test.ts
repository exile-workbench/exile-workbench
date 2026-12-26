// @layer unit. Restarts through the bank (R16, R23): AC64 a rejected snapshot row closes the ceiling, a backward wall step is clamped.
import type { RawRows } from './types.ts';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createBank, type CoreBank } from './bank.ts';
import { createBankPersistence } from './bank-persistence.ts';
import type { TransportIdentity } from './types.ts';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeStore, type FakeStore } from '../testing/fake-store.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
const START_WALL_MS = 1_800_000_000_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

type Process = { readonly clock: FakeClock; readonly store: FakeStore; readonly bank: CoreBank };

// One daemon process: a new monotonic origin at 0, the wall clock where the caller puts it.
const startProcess = async (wallMs: number, rows: RawRows | null): Promise<Process> => {
  const clock = createFakeClock({ monoMs: 0, wallMs });
  const store = createFakeStore({ clock });
  if (rows !== null) {
    store.scriptRead([{ ok: true, value: rows }]);
  }
  const log = createFakeLog();
  const persistence = createBankPersistence({
    store,
    mono: clock.mono,
    wall: clock.wall,
    log,
    identities: [OWN],
  });
  const bank = await createBank({
    identities: [OWN],
    mono: clock.mono,
    wall: clock.wall,
    log,
    persistence,
    backgroundEnabled: () => true,
  });
  return { clock, store, bank };
};

// One background search a minute for `minutes`, the wall instant of each grant appended to `grants`.
const searchEveryMinute = async (p: Process, minutes: number, grants: number[]): Promise<void> => {
  for (let m = 0; m < minutes; m += 1) {
    const grant = await p.bank.acquire(
      { identity: 'own', family: 'search', priority: 'background', origin: 'worker' },
      new AbortController().signal,
    );
    if (grant.kind === 'granted') {
      grants.push(p.clock.wall.now());
    }
    await flush();
    p.clock.advance(MINUTE_MS);
  }
};

// The newest row per key, as the store would answer the next start.
const rowsOf = (store: FakeStore): RawRows => {
  const snapshots: Record<string, string> = {};
  const histories: Record<string, string> = {};
  const incidents: Record<string, string> = {};
  for (const call of store.calls) {
    const table = { snapshot: snapshots, history: histories, incidents, rejected: null }[
      call.row.kind
    ];
    if (table !== null) {
      table[call.row.id] = call.json;
    }
  }
  return { snapshots, histories, incidents };
};

const maxInAnyHour = (grants: readonly number[]): number =>
  Math.max(
    0,
    ...grants.map((start) => grants.filter((t) => t >= start && t < start + HOUR_MS).length),
  );

describe('bank restart', () => {
  it('a rejected background row at a restart 20 min into one background search a minute keeps grants at or under 8 per rolling 3600000 ms, and a release 2 h ahead after a backward wall step is clamped to now + (instantMs - savedAtMs)', async () => {
    const grants: number[] = [];
    const first = await startProcess(START_WALL_MS, null);
    await searchEveryMinute(first, 20, grants);
    await first.bank.stop();
    expect(grants).toHaveLength(8);

    const saved = rowsOf(first.store);
    const rejected: RawRows = { ...saved, snapshots: { own: '{"v":2}' } };
    const second = await startProcess(first.clock.wall.now(), rejected);
    await searchEveryMinute(second, 75, grants);

    expect(maxInAnyHour(grants)).toBeLessThanOrEqual(8);
    expect(grants.filter((t) => t >= START_WALL_MS + 20 * MINUTE_MS)[0]).toBe(
      START_WALL_MS + 80 * MINUTE_MS,
    );
    expect(second.store.calls.some((c) => c.row.kind === 'rejected')).toBe(true);

    // W3: a snapshot saved at `savedAtMs` holds a release 5500 ms later, then the wall steps back 2 h.
    const savedAtMs = START_WALL_MS;
    const snapshot = JSON.stringify({
      v: 1,
      savedAtMs,
      families: [
        {
          name: 'search',
          gateUntilMs: 0,
          windows: [
            { rule: '', max: 1, periodMs: 60000, timeoutMs: 60000, releasesMs: [savedAtMs + 5500] },
          ],
          foreignBurns: [],
        },
      ],
      backgroundSearchesMs: [],
    });
    const stepped = await startProcess(savedAtMs - 2 * HOUR_MS, {
      snapshots: { own: snapshot },
      histories: {},
      incidents: {},
    });

    expect(stepped.bank.status().families.search?.nextSlotMs).toBe(5500);
  });
});
