// @layer module. S28 R6, AC7: the history headroom gate of both registered jobs over a real bank on a fake clock, the published
// history windows of 17.10.2026 (5:60, 10:600, 15:10800).
import type { BankStatus } from '@exile-workbench/contracts';
import type { TestStore } from '@exile-workbench/store/testing';
import { createBank } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { salesRig, type SalesRig } from './sales-rig.testing.ts';

const JOBS = ['sales-watch-poe2', 'sales-watch-poe1'] as const;
const BOTH = { enabled: true, poe1Enabled: true } as const;
/** Long enough for the 60 s and 600 s windows to clear between two grants. */
const STEP_MS = 601_000;

const HOUR_MS = 3_600_000;
const WINDOWS = [
  [5, 60],
  [10, 600],
  [15, 10_800],
] as const;

/** GGG's headers of the published windows, `sentAt` the requests it has seen. */
const headersAt = (sentAt: readonly number[], nowMs: number): Readonly<Record<string, string>> => ({
  'x-rate-limit-policy': 'trade-history-request-limit',
  'x-rate-limit-rules': 'Account',
  'x-rate-limit-account': WINDOWS.map(([max, sec]) => `${String(max)}:${String(sec)}:60`).join(','),
  'x-rate-limit-account-state': WINDOWS.map(([, sec]) => {
    const live = sentAt.filter((at) => at > nowMs - sec * 1000).length;
    return `${String(live)}:${String(sec)}:0`;
  }).join(','),
});

/** The real bank on a clock the test moves; its history family is the cold seed until an answer is observed. */
const bankOn = async (clock: { readonly ms: number }) =>
  createBank({
    identities: [{ id: 'own', account: 'Seller1#0001', exit: 'direct' }],
    mono: { now: () => clock.ms, setTimer: () => () => undefined },
    wall: { now: () => 1_800_000_000_000 + clock.ms },
    log: { info: () => undefined, warn: () => undefined },
    persistence: {
      load: async () => Promise.resolve(),
      unread: () => false,
      settle: async () => Promise.resolve(clock.ms),
      saveOn: async () => Promise.resolve(),
      health: () => ({ consecutiveFailures: 0, lastStoredMs: null }),
      stop: () => undefined,
    },
    backgroundEnabled: () => true,
  });

/** The real bank's status with `grants` background history requests granted inside the 3 h window. */
const statusAfter = async (grants: number): Promise<BankStatus> => {
  const clock = { ms: 0 };
  const bank = await bankOn(clock);
  // Published windows first, so every grant counts against them and not the cold seed.
  bank.observe({
    identity: 'own',
    family: 'history',
    spender: 'own',
    origin: 'test',
    priority: 'click',
    status: 200,
    headers: headersAt([], 0),
  });
  for (let i = 0; i < grants; i += 1) {
    clock.ms += STEP_MS;
    const grant = await bank.acquire(
      { identity: 'own', family: 'history', priority: 'background', origin: 'other' },
      new AbortController().signal,
    );
    expect(grant).toEqual({ kind: 'granted' });
  }
  return bank.status();
};

const headroomLines = (r: SalesRig): readonly unknown[] =>
  r.logs.filter((l) => l['event'] === 'sales-watch.headroom').map((l) => l['line']);

const ticksOf = async (r: SalesRig): Promise<readonly string[]> => [
  await r.tick(JOBS[0]),
  await r.tick(JOBS[1]),
];

describe('history headroom', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('both jobs enabled at 2 background slots yield with one sales-watch.headroom line and no request, and at 3 they send', async () => {
    // 15 a window, 1 sustained and 2 reserved: 12 background slots.
    const [two, three] = [await statusAfter(10), await statusAfter(9)];
    const tight = await salesRig(opened, { settings: BOTH, bankStatus: () => two });
    expect(await ticksOf(tight)).toEqual(['yielded', 'yielded']);
    expect(tight.sent).toEqual([]);
    expect(headroomLines(tight)).toEqual([
      'sales-watch yielded headroom=2',
      'sales-watch yielded headroom=2',
    ]);

    const roomy = await salesRig(opened, { settings: BOTH, bankStatus: () => three });
    expect(await ticksOf(roomy)).toEqual(['changed', 'changed']);
    expect(roomy.sent).toEqual([
      '/api/trade2/history/Fate%20of%20the%20Vaal',
      '/api/trade/history/Mercenaries',
    ]);
    expect(headroomLines(roomy)).toEqual([]);
  });

  it('an absent bank status and an absent history family yield both jobs with headroom unknown', async () => {
    const none = await statusAfter(0);
    const unread = [() => null, () => ({ ...none, families: {} })];
    for (const bankStatus of unread) {
      const r = await salesRig(opened, { settings: BOTH, bankStatus });
      expect(await ticksOf(r)).toEqual(['yielded', 'yielded']);
      expect(r.sent).toEqual([]);
      expect(headroomLines(r)).toEqual([
        'sales-watch yielded headroom=unknown',
        'sales-watch yielded headroom=unknown',
      ]);
    }
  });

  it('with only sales-watch-poe2 enabled, without a PoE1 league and without a PoE1 store PoE2 sends at 0 slots', async () => {
    const none = await statusAfter(12);
    const down = { ok: false, error: { code: 'store.unavailable', game: 'poe1' } } as const;
    const alone = [
      { settings: { enabled: true } },
      { settings: BOTH, parts: { leagueOf: () => null } },
      { settings: BOTH, parts: { storeFor: () => down } },
    ] as const;
    for (const o of alone) {
      const r = await salesRig(opened, { ...o, bankStatus: () => none });
      expect(await r.tick(JOBS[0])).toBe('changed');
      expect(r.sent).toEqual(['/api/trade2/history/Fate%20of%20the%20Vaal']);
    }
  });

  it('only the longest window decides: a full shorter window beside 3 longest slots sends, 2 longest slots beside an empty shorter window yield', async () => {
    const base = await statusAfter(0);
    const history = base.families.history;
    if (history === undefined) {
      throw new Error('the bank shows no history family');
    }
    const statusOf = (shortUsed: number, longUsed: number): BankStatus => ({
      ...base,
      families: {
        ...base.families,
        history: {
          ...history,
          windows: history.windows.map((w) => ({
            ...w,
            used: w.periodSec === 10_800 ? longUsed : shortUsed,
          })),
        },
      },
    });
    const sends = await salesRig(opened, { settings: BOTH, bankStatus: () => statusOf(5, 9) });
    expect(await ticksOf(sends)).toEqual(['changed', 'changed']);
    const yields = await salesRig(opened, { settings: BOTH, bankStatus: () => statusOf(0, 10) });
    expect(await ticksOf(yields)).toEqual(['yielded', 'yielded']);
  });

  it('with both jobs on and no history answer ever read the first tick sends, and over 24 fake hours both games read inside the background slots', async () => {
    const clock = { ms: 0 };
    const bank = await bankOn(clock);
    const sentAt: number[] = [];
    const r = await salesRig(opened, {
      settings: BOTH,
      bank,
      bankStatus: () => bank.status(),
      headers: () => {
        sentAt.push(clock.ms);
        return headersAt(sentAt, clock.ms);
      },
    });
    const outcomes: string[] = [];
    // Each job every 30 min, 15 min apart, as their schedules run.
    for (let tick = 0; tick < 96; tick += 1) {
      outcomes.push(await r.tick(tick % 2 === 0 ? JOBS[0] : JOBS[1]));
      clock.ms += HOUR_MS / 4;
    }
    expect(outcomes[0]).toBe('changed');
    const readsOf = (prefix: string): number => r.sent.filter((p) => p.startsWith(prefix)).length;
    const reads = [readsOf('/api/trade2/history/'), readsOf('/api/trade/history/')];
    // At most 10 reads a 3 h window (80 a day) pass the threshold of 3, shared evenly: neither game starves the other.
    expect(Math.min(...reads)).toBeGreaterThanOrEqual(30);
    expect(Math.max(...reads)).toBeLessThanOrEqual(40);
    const fullest = sentAt.map(
      (at) => sentAt.filter((s) => s >= at && s < at + 3 * HOUR_MS).length,
    );
    expect(Math.max(...fullest)).toBeLessThanOrEqual(12);
  }, 10_000);
});
