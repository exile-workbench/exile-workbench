// @layer unit. The bank status (R30): AC1 the 11 families in R1 order, AC55 the fields during spend.
import type { Family } from '@exile-workbench/contracts';
import { parseBankStatus } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createBackgroundCeiling } from './background-ceiling.ts';
import { createFamilyLimiter, type FamilyLimiter } from './family-limiter.ts';
import type { IncidentState } from './snapshot.ts';
import { buildStatus, type FamilyStatusInput, type StatusDeps } from './status.ts';
import { createWindow } from './window.ts';

const T = 100_000_000;
const WALL = 1_800_000_000_000;

const inputOf = (limiter: FamilyLimiter, queued: number): FamilyStatusInput => ({
  windows: limiter.windows,
  foreignBurns: limiter.foreignBurns,
  gateUntilMs: limiter.gateUntil,
  queued,
  tooManyRequests: limiter.tooManyRequests,
  foreignSpend: limiter.foreignSpend,
  spend: limiter.spend(T),
});

const deps = (): StatusDeps => ({
  health: () => ({ consecutiveFailures: 1, lastStoredMs: T - 600 }),
  wallNow: () => WALL,
});

const incident = (atMs: number, kind: IncidentState['kind']): IncidentState => ({
  atMs,
  kind,
  family: 'search',
  origin: kind === '429' ? 'own' : '',
  gateSec: 60,
  strikes: kind === '429' ? 1 : 0,
  traceId: `t${String(atMs)}`,
});

describe('status', () => {
  it('a built status lists exactly the 11 families in R1 order', () => {
    const status = buildStatus(
      {
        identity: 'own',
        families: new Map<Family, FamilyStatusInput>(),
        ceiling: createBackgroundCeiling(),
        reserved: 0,
        incidents: [],
      },
      deps(),
      T,
    );

    expect(Object.keys(status.families)).toEqual([
      'search',
      'fetch',
      'exchange',
      'history',
      'trade-data',
      'ninja',
      'cdn',
      'stash-items',
      'character',
      'ninja-builds',
      'character-poe2',
    ]);
    expect(parseBankStatus(status).ok).toBe(true);
  });

  it('during spend it reports windows, spend per origin, queue depth, nextSlotMs 0 while free and the real wait when spent, resetMs only while the ceiling is closed, the save health and the last guard verdict', () => {
    const search = createFamilyLimiter({
      family: 'search',
      windows: [createWindow({ rule: 'Account', max: 3, periodMs: 5000, timeoutMs: 60000 })],
    });
    for (const origin of ['own', 'own', 'browser']) {
      search.settle(search.hold(), T - 1000);
      search.recordSpend(origin, T - 1000);
    }
    const exchange = createFamilyLimiter({ family: 'exchange', gateUntil: T + 60000 });
    const families = new Map<Family, FamilyStatusInput>([
      ['search', inputOf(search, 2)],
      ['fetch', inputOf(createFamilyLimiter({ family: 'fetch' }), 0)],
      ['exchange', inputOf(exchange, 0)],
    ]);
    const closed = createBackgroundCeiling();
    closed.seedClosed(T - 1000);
    const incidents = [
      incident(T - 90_000_000, '429'),
      incident(T - 5000, 'restricted'),
      incident(T - 86_400_000, '429'),
      incident(T - 100, '429'),
    ];
    const open = buildStatus(
      {
        identity: 'own',
        families,
        ceiling: createBackgroundCeiling([T - 1000, T - 2000, T - 3000]),
        reserved: 0,
        incidents,
      },
      deps(),
      T,
    );
    const shut = buildStatus(
      { identity: 'own', families, ceiling: closed, reserved: 0, incidents },
      deps(),
      T,
    );

    expect(open.families.search).toEqual({
      windows: [{ max: 3, periodSec: 5, used: 3, rule: 'Account', backgroundMax: 1 }],
      queued: 2,
      gatedMs: 0,
      spend: { own: 2, browser: 1 },
      tooManyRequests: 0,
      foreignSpend: 0,
      nextSlotMs: 4500,
    });
    expect(open.families.fetch?.nextSlotMs).toBe(0);
    expect(open.families.fetch?.windows).toEqual([
      { max: 1, periodSec: 5, used: 0, rule: '', backgroundMax: 1 },
    ]);
    expect(open.families.exchange?.gatedMs).toBe(60000);
    expect(open.families.exchange?.nextSlotMs).toBe(60000);
    expect(open.backgroundSearches).toEqual({
      max: 8,
      periodSec: 3600,
      used: 3,
      reserved: 0,
      resetMs: 0,
    });
    expect(shut.backgroundSearches).toEqual({
      max: 8,
      periodSec: 3600,
      used: 8,
      reserved: 0,
      resetMs: 3599000,
    });
    expect(open.incidents.map((e) => [e.tsMs, e.kind, e.origin, e.traceId])).toEqual([
      [WALL - 100, '429', 'own', `t${String(T - 100)}`],
      [WALL - 5000, 'restricted', '', `t${String(T - 5000)}`],
    ]);
    // The save instant is a wall time like the incidents' (S15a R19 paints its age): never the age itself.
    expect(open.persisted).toEqual({ lastStoredMs: WALL - 600, consecutiveFailures: 1 });
    expect(open.guard).toEqual({ verdict: 'not-running', atMs: null });
    expect(parseBankStatus(open).ok).toBe(true);
    expect(parseBankStatus(shut).ok).toBe(true);
  });

  it('keeps at most 50 incidents and reads a store never written as null', () => {
    const incidents = Array.from({ length: 60 }, (_, i) => incident(T - i * 1000, '429'));
    const status = buildStatus(
      {
        identity: 'own',
        families: new Map(),
        ceiling: createBackgroundCeiling(),
        reserved: 0,
        incidents,
      },
      {
        health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
        wallNow: () => WALL,
      },
      T,
    );

    expect(status.incidents).toHaveLength(50);
    expect(status.incidents[0]?.tsMs).toBe(WALL);
    expect(status.persisted.lastStoredMs).toBeNull();
  });

  it('rounds a fractional monotonic save instant to a whole wall instant the contract accepts', () => {
    const status = buildStatus(
      {
        identity: 'own',
        families: new Map(),
        ceiling: createBackgroundCeiling(),
        reserved: 0,
        incidents: [],
      },
      {
        health: () => ({ consecutiveFailures: 0, lastStoredMs: T - 600.4 }),
        wallNow: () => WALL,
      },
      T + 0.25,
    );

    expect(status.persisted.lastStoredMs).toBe(WALL - 601);
    expect(parseBankStatus(status).ok).toBe(true);
  });

  it('rounds a fractional gate and a full background ceiling up so a gated or capped status still parses', () => {
    const now = T + 0.25;
    const gated = createFamilyLimiter({ family: 'fetch', gateUntil: T + 58765.4322 });
    const ceiling = createBackgroundCeiling(Array.from({ length: 8 }, (_, i) => T - 10.5 - i));
    const status = buildStatus(
      {
        identity: 'own',
        families: new Map<Family, FamilyStatusInput>([['fetch', inputOf(gated, 0)]]),
        ceiling,
        reserved: 0,
        incidents: [],
      },
      deps(),
      now,
    );

    expect(status.families.fetch?.gatedMs).toBe(58766);
    expect(Number.isInteger(status.backgroundSearches.resetMs)).toBe(true);
    expect(status.backgroundSearches.resetMs).toBeGreaterThan(0);
    expect(parseBankStatus(status).ok).toBe(true);
  });
});
