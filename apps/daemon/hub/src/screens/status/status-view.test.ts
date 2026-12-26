// @layer unit. S15a AC4-AC8, R6-R10: the Status panels' rows, Badges and head counts from one /status answer and its read time.
import type {
  BankFamilyStatus,
  BankStatus,
  Status,
  StoreHealth,
  WorkerRow,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fmtAgo, fmtClock, fmtDuration } from '../../shell/time.ts';
import {
  degradedCount,
  moduleRows,
  statusRows,
  storeRows,
  tradeRows,
  workerRows,
} from './status-view.ts';

const READ_AT = 1789990060000;

const worker = (over: Partial<WorkerRow>): WorkerRow => ({
  name: 'rates',
  game: 'poe2',
  enabled: true,
  lastTick: READ_AT - 120000,
  nextTick: null,
  lastOutcome: 'changed',
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
  ...over,
});

const family = (tooManyRequests: number): BankFamilyStatus => ({
  windows: [],
  queued: 0,
  gatedMs: 0,
  spend: {},
  tooManyRequests,
  foreignSpend: 0,
  nextSlotMs: 0,
});

const bank = (over: Partial<BankStatus>): BankStatus => ({
  identity: 'workbench',
  families: {},
  backgroundSearches: { max: 8, periodSec: 3600, used: 3, reserved: 0, resetMs: 0 },
  incidents: [],
  persisted: { lastStoredMs: null, consecutiveFailures: 0 },
  guard: { verdict: 'allow', atMs: null },
  ...over,
});

const storeHealth = (over: Partial<StoreHealth>): StoreHealth => ({
  path: 'data/workbench.db',
  bytes: 1048576,
  reachable: true,
  writable: true,
  error: null,
  checkedAtMs: READ_AT,
  quickCheck: 'skipped',
  cleanStart: true,
  lastWriteError: null,
  queued: 0,
  rejected: 0,
  refusedOps: 0,
  tornTails: 0,
  unreadableLines: 0,
  longReads: 0,
  meta: { stored: 0, failed: 0, lastError: null },
  ...over,
});

const status = (over: Partial<Status>): Status => ({
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360000,
  ready: true,
  config: { port: 17860, poe2League: 'Standard', accountName: 'exile' },
  session: true,
  store: null,
  modules: [],
  workers: [],
  ninja: null,
  liquidity: null,
  budget: null,
  paused: null,
  game: { running: false, reportedAtMs: READ_AT - 5000 },
  contracts: { violations: {} },
  ...over,
});

const byLabel = (rows: readonly { readonly label: string }[], label: string): unknown =>
  rows.find((r) => r.label === label);

describe('statusRows', () => {
  it('paused, no session, unknown game and an empty account read as R6 says', () => {
    const rows = statusRows(
      status({
        session: false,
        game: { running: null, reportedAtMs: null },
        config: { port: 17860, poe2League: '', accountName: '' },
      }),
      READ_AT,
      'poe2',
    );
    expect(rows.map((r) => r.label)).toEqual([
      'Version',
      'Revision',
      'Uptime',
      'State',
      'Port',
      'PoE2 league',
      'Account',
      'Session',
      'Game',
    ]);
    expect(byLabel(rows, 'Session')).toMatchObject({ value: 'no session', variant: 'warn' });
    // PROPOSED 11.12.2026: a stored cookie the site refused is not "no session".
    const refused = statusRows(status({ session: false, sessionRefused: true }), READ_AT, 'poe2');
    expect(byLabel(refused, 'Session')).toMatchObject({
      value: 'refused by the trade site',
      variant: 'warn',
    });
    expect(byLabel(rows, 'Game')).toEqual({ label: 'Game', value: 'unknown', variant: 'muted' });
    expect(byLabel(rows, 'Account')).toMatchObject({ value: '—', variant: null });
    expect(byLabel(rows, 'PoE2 league')).toMatchObject({ value: '—' });
    expect(byLabel(rows, 'Uptime')).toMatchObject({ value: fmtDuration(360000) });

    const free = statusRows(
      status({ game: { running: true, reportedAtMs: READ_AT - 5000, game: 'poe2' } }),
      READ_AT,
      'poe2',
    );
    expect(byLabel(free, 'Session')).toMatchObject({ value: 'cookie saved', variant: 'pos' });
    expect(byLabel(free, 'Game')).toMatchObject({
      value: 'PoE2 running',
      variant: 'warn',
      note: `reported ${fmtAgo(READ_AT - 5000, READ_AT)}`,
    });
    expect(byLabel(free, 'State')).toMatchObject({ value: 'ready', variant: 'pos' });
    expect(byLabel(statusRows(status({ ready: false }), READ_AT, 'poe2'), 'State')).toMatchObject({
      value: 'starting',
      variant: 'warn',
    });
    expect(byLabel(statusRows(status({}), READ_AT, 'poe2'), 'Game')).toMatchObject({
      value: 'closed',
      variant: 'muted',
    });
  });

  it('a long revision reads its first nine characters and copies whole', () => {
    const revision = '5dc13e3106b75a1c33b5f15e8d14dbdaa70f9e60';
    expect(byLabel(statusRows(status({ revision }), READ_AT, 'poe2'), 'Revision')).toEqual({
      label: 'Revision',
      value: '5dc13e310',
      variant: null,
      whole: revision,
    });
  });

  it('a zero report time and a zero last run are no time, never days since 1970', () => {
    const rows = statusRows(status({ game: { running: false, reportedAtMs: 0 } }), READ_AT, 'poe2');
    expect(byLabel(rows, 'Game')).toEqual({ label: 'Game', value: 'closed', variant: 'muted' });
    expect(workerRows(status({ workers: [worker({ lastTick: 0 })] }), READ_AT)[0]).toMatchObject({
      lastRun: 'not run yet',
    });
  });
});

describe('moduleRows', () => {
  it('ready, starting, failed, off Badges and the 1 failed head Badge', () => {
    const view = moduleRows(
      status({
        modules: [
          { name: 'status', state: 'ready', error: null },
          { name: 'bank', state: 'starting', error: null },
          { name: 'ninja', state: 'failed', error: 'no league' },
          { name: 'agent', state: 'off', error: null },
        ],
      }),
    );
    expect(view.rows.map((r) => [r.name, r.state.text, r.state.variant, r.error])).toEqual([
      ['status', 'ready', 'pos', '—'],
      ['bank', 'starting', 'muted', '—'],
      ['ninja', 'failed', 'danger', 'no league'],
      ['agent', 'off', 'muted', '—'],
    ]);
    expect(view.head).toBe('1 failed');
    expect(moduleRows(status({ modules: [] })).head).toBeNull();
  });
});

describe('workerRows and degradedCount', () => {
  it('failing, paused and ok health, a count of 1 for one failing worker and 0 for none', () => {
    const until = READ_AT + 300000;
    const s = status({
      workers: [
        worker({ name: 'a', degraded: true, consecutiveFailures: 3, lastOutcome: 'failed' }),
        worker({ name: 'b', standDownUntilMs: until, lastOutcome: 'yielded', game: null }),
        worker({ name: 'c', enabled: false, lastTick: null, lastOutcome: null, game: 'poe1' }),
      ],
    });
    const rows = workerRows(s, READ_AT);
    expect(rows.map((r) => [r.id, r.health.text, r.health.variant])).toEqual([
      ['a', 'failing, 3 times in a row', 'danger'],
      ['b', `paused until ${fmtClock(until)}`, 'warn'],
      ['c', 'ok', 'muted'],
    ]);
    expect(rows.map((r) => [r.name, r.on, r.lastRun, r.outcome])).toEqual([
      ['A, PoE2', 'on', fmtAgo(READ_AT - 120000, READ_AT), { text: 'failed', variant: 'danger' }],
      ['B', 'on', fmtAgo(READ_AT - 120000, READ_AT), { text: 'postponed', variant: 'warn' }],
      ['C, PoE1', 'off', 'not run yet', null],
    ]);
    expect(
      workerRows(status({ workers: [worker({ standDownUntilMs: READ_AT - 1 })] }), READ_AT)[0]
        ?.health.text,
    ).toBe('ok');
    expect(degradedCount(s)).toBe(1);
    expect(degradedCount(status({ workers: [worker({})] }))).toBe(0);
  });

  it('review W3: a job warning (a refused new-league rate) is a warn health chip where the row would read ok', () => {
    const warning = 'new-league rates refused: poe.ninja is more than 2x off the independent rate';
    expect(workerRows(status({ workers: [worker({ warning })] }), READ_AT)[0]?.health).toEqual({
      text: warning,
      variant: 'warn',
    });
  });
});

describe('the selected game', () => {
  it('under PoE1 the league row and the Store panel are PoE1 own, under PoE2 its own, and a daemon with no PoE1 store answers the absent sentence', () => {
    const store = storeHealth({ path: 'data/state-poe2.db', bytes: 28 * 1048576 });
    const both = status({
      config: { port: 17860, poe1League: 'Covens', poe2League: 'Standard', accountName: '' },
      store,
      storePoe1: { ...store, path: 'data/state-poe1.db', bytes: 564 * 1048576 },
    });
    const shown = (game: 'poe1' | 'poe2') => {
      const pane = storeRows(both, game);
      return [
        statusRows(both, READ_AT, game).filter((r) => r.label.endsWith('league')),
        pane.kind === 'rows' ? pane.rows[0]?.value : pane.text,
      ];
    };

    expect(shown('poe1')).toEqual([
      [{ label: 'PoE1 league', value: 'Covens', variant: null }],
      '564 MB',
    ]);
    expect(shown('poe2')).toEqual([
      [{ label: 'PoE2 league', value: 'Standard', variant: null }],
      '28 MB',
    ]);
    expect(storeRows(status({ store }), 'poe1')).toEqual({
      kind: 'empty',
      text: 'no store in this answer',
    });
  });
});

describe('storeRows', () => {
  it('an unreachable 50 MB store with 2 torn tails, and a null store', () => {
    const view = storeRows(
      status({
        store: storeHealth({
          tornTails: 2,
          cleanStart: false,
          quickCheck: 'pending',
          bytes: 52428800,
          reachable: false,
          error: 'EBUSY',
        }),
      }),
      'poe2',
    );
    expect(view.kind).toBe('rows');
    const rows = view.kind === 'rows' ? view.rows : [];
    expect(byLabel(rows, 'Size')).toEqual({
      label: 'Size',
      value: '50 MB',
      variant: null,
      whole: 'data/workbench.db',
    });
    expect(byLabel(rows, 'Reachable')).toMatchObject({
      value: 'no',
      variant: 'danger',
      tip: 'EBUSY',
    });
    expect(byLabel(rows, 'Writable')).toMatchObject({ value: 'yes', variant: 'pos' });
    expect(byLabel(rows, 'Torn tails')).toMatchObject({ value: '2', variant: 'warn' });
    expect(byLabel(rows, 'Queued')).toMatchObject({ value: '0', variant: null });
    expect(byLabel(rows, 'Quick check')).toMatchObject({ value: 'pending', variant: 'muted' });
    expect(byLabel(rows, 'Clean start')).toMatchObject({ value: 'no', variant: 'warn' });
    expect(storeRows(status({ store: null }), 'poe2')).toEqual({
      kind: 'empty',
      text: 'no store in this answer',
    });
  });
});

describe('tradeRows', () => {
  it("under PoE1 the pass age is PoE1's own with no unique overviews row (its one pass holds them), and a dash with no PoE1 pass", () => {
    const agesOf = (ninja: Status['ninja']) => tradeRows(status({ ninja }), READ_AT, 'poe1').ages;
    const poe2 = { passAgeMs: 60000, uniquesAgeMs: 90000 };
    expect(agesOf({ ...poe2, poe1PassAgeMs: 300000 })).toEqual([
      { label: 'poe.ninja pass', value: fmtDuration(300000), variant: null },
    ]);
    expect(agesOf(poe2)).toEqual([{ label: 'poe.ninja pass', value: '—', variant: null }]);
  });

  it('429 counts summed, the recent incident, two violation rows, the pass age and a dash for a null unique age, and a null budget', () => {
    const at = READ_AT - 1800000;
    const view = tradeRows(
      status({
        budget: bank({
          families: { search: family(1), fetch: family(2) },
          incidents: [
            {
              tsMs: at,
              kind: '429',
              family: 'fetch',
              origin: 'overlay',
              gateSec: 60,
              strikes: 1,
              traceId: 't-1',
            },
          ],
        }),
        ninja: { passAgeMs: 60000, uniquesAgeMs: null },
        contracts: {
          violations: {
            Trade2FetchAnswer: { count: 2, lastAtMs: READ_AT - 60000, lastPath: 'result.0' },
            Trade2SearchAnswer: { count: 1, lastAtMs: READ_AT - 7200000, lastPath: 'id' },
          },
        },
      }),
      READ_AT,
      'poe2',
    );
    expect(view.budget.kind).toBe('rows');
    const rows = view.budget.kind === 'rows' ? view.budget.rows : [];
    expect(byLabel(rows, 'Background searches')).toMatchObject({ value: '3 / 8 per 1 h' });
    expect(byLabel(rows, 'Rate limits')).toMatchObject({
      value: 'refused by the site 3 times',
      variant: 'danger',
    });
    expect(byLabel(rows, 'Recent incident')).toMatchObject({
      value: `fetch refused by the site at ${fmtClock(at)}`,
      variant: 'warn',
    });
    expect(view.ages).toEqual([
      { label: 'poe.ninja pass', value: fmtDuration(60000), variant: null },
      { label: 'Unique overviews', value: '—', variant: null },
    ]);
    expect(view.violations).toEqual({
      kind: 'rows',
      rows: [
        {
          schema: 'Trade2SearchAnswer',
          count: '1',
          ago: fmtAgo(READ_AT - 7200000, READ_AT),
          path: 'id',
        },
        {
          schema: 'Trade2FetchAnswer',
          count: '2',
          ago: fmtAgo(READ_AT - 60000, READ_AT),
          path: 'result.0',
        },
      ],
    });

    const quiet = tradeRows(
      status({
        budget: bank({
          families: { search: family(0) },
          incidents: [
            {
              tsMs: READ_AT - 3600000,
              kind: 'restricted',
              family: 'search',
              origin: 'x',
              gateSec: 1,
              strikes: 1,
              traceId: 't',
            },
          ],
        }),
      }),
      READ_AT,
      'poe2',
    );
    const quietRows = quiet.budget.kind === 'rows' ? quiet.budget.rows : [];
    expect(byLabel(quietRows, 'Rate limits')).toBeUndefined();
    expect(byLabel(quietRows, 'Recent incident')).toBeUndefined();
    expect(quiet.violations).toEqual({ kind: 'empty', text: 'no contract violations' });
    expect(quiet.ages.map((r) => r.value)).toEqual(['—', '—']);
    expect(tradeRows(status({ budget: null }), READ_AT, 'poe2').budget).toEqual({
      kind: 'empty',
      text: 'no bank in this answer',
    });
  });
});
