// @layer unit. S15a AC20, AC21, R19, R20: the Budget panels from a BankStatus and its read time, and the window, tone and spend derivations.
import type { BankFamilyStatus, BankStatus } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fmtAgo, fmtDateTime, fmtIn } from '../../shell/time.ts';
import { budgetPanels, fmtWindow, meterTone, spendParts } from './budget-view.ts';

const READ_AT = 1789990060000;

const family = (over: Partial<BankFamilyStatus>): BankFamilyStatus => ({
  windows: [{ max: 10, periodSec: 300, used: 8, rule: 'Ip', backgroundMax: 4 }],
  queued: 1,
  gatedMs: 0,
  spend: { overlay: 1 },
  tooManyRequests: 0,
  foreignSpend: 0,
  nextSlotMs: 0,
  ...over,
});

const bank = (over: Partial<BankStatus>): BankStatus => ({
  identity: 'workbench',
  families: { search: family({}), fetch: family({ gatedMs: 5000, nextSlotMs: 2000 }) },
  backgroundSearches: { max: 8, periodSec: 3600, used: 3, reserved: 0, resetMs: 0 },
  incidents: [],
  persisted: { lastStoredMs: READ_AT - 60000, consecutiveFailures: 0 },
  guard: { verdict: 'allow', atMs: READ_AT - 30000 },
  ...over,
});

describe('budgetPanels', () => {
  it('S2 R35, R36: a closed origin reads session refused until a session save, a pause its time left, none nothing stopped', () => {
    const stopped = budgetPanels(
      bank({
        stops: {
          refused: [{ family: 'trade-data', origin: 'local-module-account' }],
          paused: [{ family: 'fetch', priority: 'agent', leftMs: 90_000 }],
        },
      }),
      READ_AT,
    );
    const open = budgetPanels(bank({}), READ_AT);
    expect([stopped.kind, open.kind]).toEqual(['panels', 'panels']);
    expect(stopped.kind === 'panels' ? stopped.stops : null).toEqual({
      kind: 'rows',
      rows: [
        {
          family: 'trade-data',
          scope: 'local-module-account',
          state: { text: 'session refused', variant: 'danger' },
          opens: 'after a session save',
        },
        {
          family: 'fetch',
          scope: 'agent',
          state: { text: 'paused', variant: 'warn' },
          opens: fmtIn(READ_AT + 90_000, READ_AT),
        },
      ],
    });
    expect(open.kind === 'panels' ? open.stops : null).toEqual({
      kind: 'empty',
      text: 'nothing stopped',
    });
  });

  it('open and resets in 2 min, a dash and in 5 s, free and a warn save health, and a null budget', () => {
    const open = budgetPanels(bank({}), READ_AT);
    expect(open.kind).toBe('panels');
    if (open.kind !== 'panels') {
      return;
    }
    expect(open.background).toEqual({
      used: '3 / 8 per 1 h',
      pct: 38,
      tone: null,
      reset: 'open',
    });
    expect(open.families.map((f) => [f.family, f.gated, f.nextSlot])).toEqual([
      ['search', '—', 'free'],
      ['fetch', fmtIn(READ_AT + 5000, READ_AT), fmtIn(READ_AT + 2000, READ_AT)],
    ]);
    expect(open.state).toEqual({
      identity: 'workbench',
      save: { text: fmtAgo(READ_AT - 60000, READ_AT), variant: 'muted' },
    });
    expect(open.windows[0]).toEqual({
      family: 'search',
      rule: 'Ip',
      window: '5 min',
      usedMax: '8 / 10',
      backgroundMax: '4',
      left: '2',
      pct: 80,
      tone: 'warn',
    });
    expect(open.incidents).toEqual({ kind: 'empty', text: 'no incidents in 24 h' });

    const shut = budgetPanels(
      bank({
        backgroundSearches: { max: 8, periodSec: 3600, used: 8, reserved: 0, resetMs: 120000 },
        persisted: { lastStoredMs: null, consecutiveFailures: 2 },
        incidents: [
          {
            tsMs: READ_AT - 600000,
            kind: 'restricted',
            family: 'fetch',
            origin: 'overlay',
            gateSec: 60,
            strikes: 2,
            traceId: 't-9',
          },
        ],
      }),
      READ_AT,
    );
    if (shut.kind !== 'panels') {
      throw new Error('expected panels');
    }
    expect(shut.background).toMatchObject({
      reset: `resets ${fmtIn(READ_AT + 120000, READ_AT)}`,
      pct: 100,
      tone: 'danger',
    });
    expect(shut.state.save).toEqual({ text: 'never', variant: 'warn' });
    expect(shut.incidents).toEqual({
      kind: 'rows',
      rows: [
        {
          at: fmtDateTime(READ_AT - 600000),
          kind: { text: 'restricted by the site', variant: 'danger' },
          family: 'fetch',
          origin: 'overlay',
          gate: '60 s',
          strikes: '2',
          traceId: 't-9',
        },
      ],
    });
    expect(budgetPanels(null, READ_AT)).toEqual({ kind: 'empty', text: 'no bank in this answer' });
  });

  it('a zero save time reads never, never days since 1970', () => {
    const zero = budgetPanels(
      bank({
        persisted: { lastStoredMs: 0, consecutiveFailures: 0 },
      }),
      READ_AT,
    );
    if (zero.kind !== 'panels') {
      throw new Error('expected panels');
    }
    expect(zero.state.save).toEqual({ text: 'never', variant: 'muted' });
  });
});

describe('fmtWindow, meterTone and spendParts', () => {
  it('the seven windows, the four tones and the spend order', () => {
    expect([5, 60, 300, 3600, 10800, 5400, Number.NaN].map(fmtWindow)).toEqual([
      '5 s',
      '1 min',
      '5 min',
      '1 h',
      '3 h',
      '90 min',
      '—',
    ]);
    expect([meterTone(7, 10), meterTone(8, 10), meterTone(10, 10), meterTone(1, 0)]).toEqual([
      null,
      'warn',
      'danger',
      'danger',
    ]);
    expect(spendParts({ b: 2, a: 2, c: 5000 })).toEqual(['c 5,000', 'a 2', 'b 2']);
    expect(spendParts({})).toEqual([]);
  });

  it('a request the site answered 429 reads refused by the site, and a large window groups its digits', () => {
    const view = budgetPanels(
      bank({
        families: {
          fetch: family({
            windows: [{ max: 1000, periodSec: 10800, used: 2, rule: 'Ip', backgroundMax: 899 }],
          }),
        },
        incidents: [
          {
            tsMs: READ_AT,
            kind: '429',
            family: 'fetch',
            origin: 'own',
            gateSec: 60,
            strikes: 1,
            traceId: 'bank-1',
          },
        ],
      }),
      READ_AT,
    );
    if (view.kind !== 'panels' || view.incidents.kind !== 'rows') {
      throw new Error('expected panels with incidents');
    }
    expect(view.incidents.rows[0]?.kind.text).toBe('refused by the site');
    expect(view.windows[0]?.usedMax).toBe('2 / 1,000');
  });

  it('review S1: 7 used with 1 slot kept for shop-watch reads "7 / 8 per 1 h, 1 reserved" with the market wait', () => {
    const kept = budgetPanels(
      bank({
        backgroundSearches: { max: 8, periodSec: 3600, used: 7, reserved: 1, resetMs: 60000 },
      }),
      READ_AT,
    );
    if (kept.kind !== 'panels') {
      throw new Error('expected panels');
    }
    expect(kept.background).toMatchObject({
      used: '7 / 8 per 1 h, 1 reserved',
      reset: `resets ${fmtIn(READ_AT + 60000, READ_AT)}`,
    });
  });
});
