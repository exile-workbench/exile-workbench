// @layer unit. The My market rows, triage groups, cells, rounding, sort and filter, pure.
import {
  ItemSummarySchema,
  ListingIdSchema,
  MyMarketAnswerSchema,
  type ItemSummary,
  type ListingId,
  type MyMarketAnswer,
} from '../index.ts';
import { describe, expect, it } from 'vitest';
import { fmtDateTime } from '../common/time-text.ts';
import {
  amountKey,
  askCell,
  changeCell,
  listedCell,
  SORT_KEYS,
  cutCell,
  DEFAULT_GROUP,
  DEFAULT_SORT,
  filterRows,
  GROUPS,
  groupCounts,
  groupOf,
  inGroup,
  marketRows,
  priceCell,
  roundAsk,
  shownGroup,
  sortRows,
  targetCell,
  verdictCell,
  type MarketRow,
} from './my-market-view.ts';

const NOW = 1_793_440_800_000;

type RowSeed = {
  readonly id: string;
  readonly ask?: { readonly amount: number | null; readonly currency: string | null } | null;
  readonly action?: 'silent' | 'thin' | 'overpriced' | 'underpriced' | 'unsold' | 'ok';
  readonly reason?: string;
  readonly target?: { readonly amount: number; readonly currency: string } | null;
  readonly comparablesN?: number | null;
  readonly nextCut?: {
    readonly dueInHours: number;
    readonly due: boolean;
    readonly target: number;
  } | null;
  readonly sold?: {
    readonly at: number;
    readonly amount: number;
    readonly currency: string;
  } | null;
};

const raw = (seed: RowSeed): unknown => ({
  listingId: seed.id,
  firstSeenMs: NOW - 3_600_000,
  ask:
    seed.ask === null
      ? null
      : { amount: 9, currency: 'exalted', priceType: '~price', ...(seed.ask ?? {}) },
  band: { price: 3, low: 3, high: 5, currency: 'exalted' },
  status: 'ok',
  checkTs: NOW - 60_000,
  comparablesN: seed.comparablesN ?? 7,
  verdict: {
    action: seed.action ?? 'ok',
    reason: seed.reason ?? '',
    target: seed.target === undefined ? { amount: 4, currency: 'exalted' } : seed.target,
  },
  nextCut:
    seed.nextCut === undefined || seed.nextCut === null
      ? null
      : { listedHours: 24, ...seed.nextCut },
  deferredUntil: null,
  priced: 'replay',
  sold: seed.sold ?? null,
});

const answerOf = (seeds: readonly RowSeed[]): MyMarketAnswer =>
  MyMarketAnswerSchema.parse({ ok: true, league: 'Standard', rows: seeds.map(raw) });

const summary = (label: string, sub: string | null): ItemSummary =>
  ItemSummarySchema.parse({ label, sub, mods: [] });

const rowsOf = (
  seeds: readonly RowSeed[],
  items: ReadonlyMap<ListingId, ItemSummary | null> = new Map(),
): readonly MarketRow[] => marketRows(answerOf(seeds), items);

const one = (seed: RowSeed): MarketRow => {
  const [row] = rowsOf([seed]);
  if (row === undefined) {
    throw new Error('no row');
  }
  return row;
};

const ids = (rows: readonly MarketRow[]): string[] => rows.map((r) => r.row.listingId);

describe('my market view', () => {
  it("rows keep the answer's order and a row with no item is labelled with its listing id", () => {
    const rows = rowsOf(
      [{ id: 'bbb2' }, { id: 'aaa1' }],
      new Map([[ListingIdSchema.parse('aaa1'), summary('Grim Bite', 'Ultimate Leather')]]),
    );
    expect(ids(rows)).toEqual(['bbb2', 'aaa1']);
    expect(rows.map((r) => [r.label, r.sub])).toEqual([
      ['bbb2', null],
      ['Grim Bite', 'Ultimate Leather'],
    ]);
    const nulled = rowsOf([{ id: 'ccc3' }], new Map([[ListingIdSchema.parse('ccc3'), null]]));
    expect(nulled[0]?.label).toBe('ccc3');
  });

  it('a verdict with no badge carries its whole reason as the tip, and the No verdict group names the refusals', () => {
    const reason = 'an unrevealed modifier: reveal it, then list the item again';
    expect(verdictCell(one({ id: 'quiet', action: 'silent', reason }))).toMatchObject({
      text: reason,
      tip: reason,
      badge: null,
    });
    expect(GROUPS.find((g) => g.key === 'silent')?.tip).toContain('refused');
  });

  it('group counts match their rows, a sold row is in Sold and All only, and the default group is Need action', () => {
    const rows = rowsOf([
      { id: 'over1', action: 'overpriced' },
      { id: 'under2', action: 'underpriced' },
      { id: 'ok3', action: 'ok' },
      { id: 'thin4', action: 'thin', reason: 'only 2 comparables' },
      { id: 'unsold5', action: 'unsold', reason: 'listed 3 d, no sale' },
      { id: 'silent6', action: 'silent', reason: 'not priced yet' },
      { id: 'sold7', action: 'overpriced', sold: { at: NOW, amount: 3, currency: 'divine' } },
    ]);
    expect(GROUPS.map((g) => g.label)).toEqual([
      'Need action',
      'Priced',
      'Thin',
      'Unsold',
      'No verdict',
      'Sold',
      'All',
    ]);
    expect(groupCounts(rows)).toEqual({
      need: 2,
      priced: 1,
      thin: 1,
      unsold: 1,
      silent: 1,
      sold: 1,
      all: 7,
    });
    const sold = rows.find((r) => r.row.listingId === 'sold7');
    expect(sold === undefined ? null : groupOf(sold)).toBe('sold');
    expect(
      GROUPS.filter((g) => sold !== undefined && inGroup(sold, g.key)).map((g) => g.key),
    ).toEqual(['sold', 'all']);
    expect(DEFAULT_GROUP).toBe('need');
    expect(GROUPS.find((g) => g.key === DEFAULT_GROUP)?.label).toBe('Need action');
  });

  it('with no pick the shown group is the first non-empty one in group order, Need action when every group is empty, and a pick wins even when empty', () => {
    const silentOnly = groupCounts(
      rowsOf([
        { id: 's1', action: 'silent', reason: 'not priced yet' },
        { id: 's2', action: 'silent', reason: 'not priced yet' },
      ]),
    );
    expect(shownGroup(silentOnly, null)).toBe('silent');
    expect(
      shownGroup(groupCounts(rowsOf([{ id: 't1', action: 'thin' }, { id: 'o2' }])), null),
    ).toBe('priced');
    expect(shownGroup(groupCounts([]), null)).toBe('need');
    expect(shownGroup(silentOnly, 'need')).toBe('need');
    expect(shownGroup(silentOnly, 'all')).toBe('all');
  });

  it("a thin row's verdict cell is its reason, an overpriced row the Badge with tip 7 comparables, a sold row sold 3 div, and an underpriced one the Badge in the raise's colour", () => {
    expect(
      verdictCell(one({ id: 't1', action: 'thin', reason: 'only 2 comparables' })),
    ).toMatchObject({
      text: 'only 2 comparables',
      badge: null,
    });
    expect(verdictCell(one({ id: 'o1', action: 'overpriced', comparablesN: 7 }))).toMatchObject({
      text: 'overpriced',
      badge: 'danger',
      tip: '7 comparables',
    });
    expect(verdictCell(one({ id: 'u1', action: 'underpriced' }))).toMatchObject({
      text: 'underpriced',
      badge: 'pos',
    });
    const at = NOW - 7_200_000;
    expect(
      verdictCell(one({ id: 's1', sold: { at, amount: 3, currency: 'divine' } })),
    ).toMatchObject({
      text: 'sold 3 div',
      badge: 'muted',
      tip: fmtDateTime(at),
    });
  });

  it('targets 9.94, 10.4 and 0.04 show and copy 9.9, 10 and 0.1, a large one shows its digits grouped and copies them bare, change on ask 12 is −2.1 ex negative, a divine target over an exalted ask shows no change', () => {
    const cellAt = (amount: number) =>
      targetCell(one({ id: 'x1', target: { amount, currency: 'exalted' } }));
    expect([cellAt(9.94), cellAt(10.4), cellAt(0.04)].map((c) => [c.text, c.copy])).toEqual([
      ['9.9 ex', '9.9'],
      ['10 ex', '10'],
      ['0.1 ex', '0.1'],
    ]);
    expect(cellAt(2250)).toMatchObject({ text: '2,250 ex', copy: '2250' });
    expect([roundAsk(9.94), roundAsk(10.4), roundAsk(0.04)]).toEqual([9.9, 10, 0.1]);
    expect(targetCell(one({ id: 'n1', target: null })).text).toBe('—');

    const cut = changeCell(
      one({
        id: 'c1',
        ask: { amount: 12, currency: 'exalted' },
        target: { amount: 9.94, currency: 'exalted' },
      }),
    );
    expect(cut).toMatchObject({ text: '−2.1 ex', ink: 'neg' });
    const raise = changeCell(
      one({
        id: 'c2',
        ask: { amount: 3, currency: 'exalted' },
        target: { amount: 4, currency: 'exalted' },
      }),
    );
    expect(raise).toMatchObject({ text: '+1 ex', ink: 'pos' });
    const other = changeCell(
      one({
        id: 'c3',
        ask: { amount: 12, currency: 'exalted' },
        target: { amount: 1, currency: 'divine' },
      }),
    );
    expect(other).toMatchObject({ text: '—', ink: null });
  });

  it('a due cut reads due beside 90 ex in warn ink, in 3 h reads in 3 h, an underpriced or sold row shows nothing, a null cut on an ok row shows the dash with the schedule tip', () => {
    const due = cutCell(one({ id: 'd1', nextCut: { dueInHours: 0, due: true, target: 90 } }));
    expect(due).toMatchObject({ lead: 'due', text: '90 ex', ink: 'warn', copy: '90' });
    const later = cutCell(one({ id: 'd2', nextCut: { dueInHours: 3, due: false, target: 90 } }));
    expect(later).toMatchObject({ lead: 'in 3 h', text: '90 ex', ink: 'dim' });
    const under = cutCell(
      one({ id: 'u1', action: 'underpriced', nextCut: { dueInHours: 0, due: true, target: 90 } }),
    );
    expect(under.text).toBe('');
    const sold = cutCell(
      one({
        id: 's1',
        sold: { at: NOW, amount: 3, currency: 'divine' },
        nextCut: { dueInHours: 0, due: true, target: 90 },
      }),
    );
    expect(sold.text).toBe('');
    const none = cutCell(one({ id: 'k1', action: 'ok', nextCut: null }));
    expect(none).toMatchObject({
      text: '—',
      tip: 'no cut schedule: set one in Configure under Market watch',
    });
  });

  it('ask descending orders divine, chaos, exalted, none, a second click reverses the priced rows with none last, ties keep the answer order, and the filter leather keeps label or sub matches', () => {
    const rows = rowsOf(
      [
        { id: 'ex5', ask: { amount: 5, currency: 'exalted' } },
        { id: 'none', ask: null },
        { id: 'ch1', ask: { amount: 1, currency: 'chaos' } },
        { id: 'dv1', ask: { amount: 1, currency: 'divine' } },
        { id: 'tie5', ask: { amount: 5, currency: 'exalted' } },
      ],
      new Map([
        [ListingIdSchema.parse('ex5'), summary('Leather Belt', null)],
        [ListingIdSchema.parse('ch1'), summary('Grim Bite', 'Ultimate LEATHER')],
        [ListingIdSchema.parse('dv1'), summary('Sapphire Ring', null)],
      ]),
    );
    expect(ids(sortRows(rows, 'ask', 'desc'))).toEqual(['dv1', 'ch1', 'ex5', 'tie5', 'none']);
    expect(ids(sortRows(rows, 'ask', 'asc'))).toEqual(['ex5', 'tie5', 'ch1', 'dv1', 'none']);
    expect(DEFAULT_SORT).toEqual({ key: 'change', dir: 'desc' });
    expect(ids(filterRows(rows, 'leather'))).toEqual(['ex5', 'ch1']);
    expect(ids(filterRows(rows, ''))).toHaveLength(5);
    expect([
      amountKey(5, 'exalted'),
      amountKey(1, 'divine'),
      amountKey(2, 'mirror'),
      amountKey(null, 'chaos'),
    ]).toEqual([1e9 + 5, 3e9 + 1, 2, null]);
    for (const key of SORT_KEYS) {
      expect(sortRows(rows, key, 'asc')).toHaveLength(5);
    }
  });

  it('the price cell reads the price over the band, or one amount, with its pricing tip, the listed cell its age, and the ask cell its amount or the dash', () => {
    const base = one({ id: 'b1' });
    expect(priceCell(base, NOW)).toMatchObject({
      text: '3 ex',
      band: '3–5',
      tip: `checked ${fmtDateTime(NOW - 60_000)}`,
    });
    const never = { ...base, row: { ...base.row, priced: 'never' as const, band: null } };
    expect(priceCell(never, NOW)).toMatchObject({ text: '—', tip: 'not priced yet' });
    const equal = {
      ...base,
      row: { ...base.row, band: { price: 4, low: 4, high: 4, currency: 'chaos' } },
    };
    expect(priceCell(equal, NOW)).toMatchObject({ text: '4 c', band: null });
    const deferred = { ...base, row: { ...base.row, deferredUntil: NOW + 60_000 } };
    expect(priceCell(deferred, NOW).tip).toBe(
      `checked ${fmtDateTime(NOW - 60_000)}\nnext try after ${fmtDateTime(NOW + 60_000)}`,
    );
    const refused = { ...base, row: { ...base.row, status: 'insufficient_data' as const } };
    expect(priceCell(refused, NOW).tip).toBe(
      `no price from the asks found\nchecked ${fmtDateTime(NOW - 60_000)}`,
    );
    expect(listedCell(base, NOW)).toMatchObject({
      text: '1 h ago',
      tip: fmtDateTime(NOW - 3_600_000),
    });
    // A zero first-seen time is no time, never a 1970 date.
    const unseen = { ...base, row: { ...base.row, firstSeenMs: 0 } };
    expect(listedCell(unseen, NOW)).toMatchObject({ text: '—' });
    expect(JSON.stringify(listedCell(unseen, NOW))).not.toContain('1970');
    expect(askCell(base).text).toBe('9 ex');
    expect(askCell(one({ id: 'a2', ask: null })).text).toBe('—');
  });

  it('an ask keeps its hundredths, and Change is the shown target less the shown ask', () => {
    const at = (amount: number) =>
      one({
        id: 'h1',
        ask: { amount, currency: 'divine' },
        target: { amount: 10, currency: 'divine' },
      });
    expect(askCell(at(137.5)).text).toBe('137.5 div');
    expect(askCell(at(10.25)).text).toBe('10.25 div');
    expect(changeCell(at(10.25)).text).toBe('−0.25 div');
  });

  it.each([
    {
      price: 13.749999999999998,
      low: 13.749999999999998,
      high: 27.499999999999996,
      says: ['14 ex', '14–27'],
    },
    { price: 4.04, low: 4.04, high: 9.96, says: ['4 ex', '4–10'] },
    { price: 9.96, low: 9.96, high: 10.04, says: ['10 ex', null] },
    { price: 2, low: 10, high: 20, says: ['2 ex', '10–20'] },
    { price: 2, low: 22, high: 22, says: ['2 ex', '22'] },
  ])(
    'the price $price and its band of $low to $high are rounded as the target is, never a raw float (live Hub rows, 19.12.2026)',
    ({ price, low, high, says }) => {
      const base = one({ id: 'b2' });
      const band = { price, low, high, currency: 'exalted' };
      const got = priceCell({ ...base, row: { ...base.row, band } }, NOW);
      expect([got.text, got.band]).toEqual(says);
    },
  );

  it("a band over the price is told as the ask for somebody who can wait, and Priced takes an ask from the price to the band's high", () => {
    const base = one({ id: 'b3' });
    const tipOf = (low: number, high: number) =>
      priceCell(
        { ...base, row: { ...base.row, band: { price: 2, low, high, currency: 'exalted' } } },
        NOW,
      ).tip?.split('\n')[0];
    expect([tipOf(10, 20), tipOf(10, 10), tipOf(2, 20)]).toEqual([
      '10 ex if you can wait, up to 20',
      '10 ex if you can wait',
      `checked ${fmtDateTime(NOW - 60_000)}`,
    ]);
    expect(GROUPS.find(({ key }) => key === 'priced')?.tip).toBe(
      "the ask is from the price up to the band's high",
    );
  });
});
