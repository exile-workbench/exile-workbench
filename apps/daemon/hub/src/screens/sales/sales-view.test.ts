// @layer unit. S15b AC19, AC23, R19, R21: the Sales row cells and the three KPI totals, each row at its own rates.
import { ListingIdSchema, type SalesRow } from '@exile-workbench/contracts';
import { fmtAgo, fmtDateTime } from '../../shell/time.ts';
import { describe, expect, it } from 'vitest';
import {
  inWindow,
  roundTotal,
  SALES_COLUMNS,
  saleRows,
  salesKpiAll,
  salesTotals,
  WINDOWS,
} from './sales-view.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_793_440_800_000;

const row = (over: Partial<SalesRow> & { readonly id: string }): SalesRow => {
  const { id, ...rest } = over;
  return {
    listingId: ListingIdSchema.parse(id),
    soldAt: NOW - HOUR,
    price: { amount: 3, currency: 'divine' },
    chaosValue: 450,
    rates: { divine: 150, exalted: 3 },
    item: { name: 'Grim Bite', typeLine: 'Ultimate Leather' },
    stamped: true,
    ask: { amount: 3, currency: 'divine', priceType: '~price', indexedAtMs: NOW - DAY },
    ...rest,
  };
};

describe('sales view', () => {
  it('a stamped row with an ask reads listed and its ask, an unstamped row with ask null reads ledger and the dash, and the price cell precedes the ask cell', () => {
    const [listed, ledger] = saleRows(
      [
        row({
          id: 'a1',
          ask: { amount: 4, currency: 'divine', priceType: '~b/o', indexedAtMs: 1 },
        }),
        row({
          id: 'b2',
          stamped: false,
          ask: null,
          soldAt: NOW - 2 * HOUR,
          price: { amount: 40, currency: 'exalted' },
          item: { typeLine: 'Sapphire Ring' },
        }),
      ],
      NOW,
    );
    expect(listed).toMatchObject({
      key: `a1:${String(NOW - HOUR)}`,
      label: 'Grim Bite',
      sub: 'Ultimate Leather',
      soldText: '3 divine',
      askText: '4 divine',
      link: 'listed',
      whenText: fmtAgo(NOW - HOUR, NOW),
      whenTip: fmtDateTime(NOW - HOUR),
    });
    expect(ledger).toMatchObject({
      label: 'Sapphire Ring',
      sub: null,
      soldText: '40 exalted',
      askText: '—',
      link: 'ledger',
    });
    expect(listed?.linkTip).not.toBe(ledger?.linkTip);
    // A zero sale time is no time, never a 1970 date.
    const [zero] = saleRows([row({ id: 'z0', soldAt: 0 })], NOW);
    expect(zero).toMatchObject({ whenText: '—', whenTip: '—' });
    expect(SALES_COLUMNS.indexOf('Sold for')).toBeLessThan(SALES_COLUMNS.indexOf('Ask then'));
    expect(SALES_COLUMNS).toEqual(['Item', 'Sold for', 'Ask then', 'Link', 'When']);
  });

  it("sales 1 h, 3 d, 20 d ago and 1 min ahead count 2, 3 and 4, 300 chaos at exalted rate 3 and divine rate 150 adds 100 exalted and 2 divine, a null chaosValue counts with 1 unpriced and adds nothing, a priced row with a null divine rate makes its window's divine total null and keeps the exalted total, and a sale exactly 7 days old is in 7 d", () => {
    const at = (soldAt: number, id: string): SalesRow =>
      row({ id, soldAt, chaosValue: 300, rates: { divine: 150, exalted: 3 } });
    const counted = salesTotals(
      [
        at(NOW + 60_000, 'f'),
        at(NOW - HOUR, 'h'),
        at(NOW - 3 * DAY, 'd3'),
        at(NOW - 20 * DAY, 'd20'),
      ],
      NOW,
    );
    expect([counted.h24.count, counted.d7.count, counted.d30.count]).toEqual([2, 3, 4]);
    expect(counted.d30).toEqual({ count: 4, divine: 8, exalted: 400, unpriced: 0 });

    const one = salesTotals([at(NOW - HOUR, 'one')], NOW);
    expect(one.h24).toEqual({ count: 1, divine: 2, exalted: 100, unpriced: 0 });

    const unpriced = salesTotals([at(NOW - HOUR, 'p'), row({ id: 'u', chaosValue: null })], NOW);
    expect(unpriced.h24).toEqual({ count: 2, divine: 2, exalted: 100, unpriced: 1 });
    const noExalted = salesTotals([row({ id: 'x', rates: { divine: 150, exalted: null } })], NOW);
    expect(noExalted.h24).toEqual({ count: 1, divine: 0, exalted: 0, unpriced: 1 });

    const noDivine = salesTotals(
      [at(NOW - HOUR, 'p'), row({ id: 'n', chaosValue: 30, rates: { divine: null, exalted: 3 } })],
      NOW,
    );
    expect(noDivine.h24).toEqual({ count: 2, divine: null, exalted: 110, unpriced: 0 });
    // The divine-less row is 3 d old: only its 7 d and 30 d windows lose the divine total.
    const older = salesTotals(
      [
        at(NOW - HOUR, 'p'),
        row({ id: 'n', soldAt: NOW - 3 * DAY, rates: { divine: null, exalted: 3 } }),
      ],
      NOW,
    );
    expect([older.h24.divine, older.d7.divine, older.d30.divine]).toEqual([2, null, null]);

    const [d7, d30, all] = WINDOWS;
    expect(WINDOWS.map((w) => [w.label, w.ms])).toEqual([
      ['7 d', 604_800_000],
      ['30 d', 2_592_000_000],
      ['All', null],
    ]);
    expect(inWindow(NOW - 7 * DAY, d7.ms, NOW)).toBe(true);
    expect(inWindow(NOW - 7 * DAY - 1, d7.ms, NOW)).toBe(false);
    expect(inWindow(NOW - 31 * DAY, d30.ms, NOW)).toBe(false);
    expect(inWindow(0, all.ms, NOW)).toBe(true);
    expect(salesTotals([row({ id: 's', soldAt: NOW - 7 * DAY })], NOW).d7.count).toBe(1);

    expect([roundTotal(9.94), roundTotal(10.4), roundTotal(0.04), roundTotal(0)]).toEqual([
      9.9, 10, 0.1, 0,
    ]);
  });

  it('the All cell counts every held sale, 40 d old included, in each game: PoE1 in divine and chaos, PoE2 in divine and exalted', () => {
    const rows = [
      row({ id: 'a1', soldAt: NOW - HOUR }),
      row({ id: 'a2', soldAt: NOW - 40 * DAY }),
      row({ id: 'a3', soldAt: NOW - 90 * DAY, chaosValue: null }),
    ];
    expect(salesKpiAll('poe1', rows)).toEqual({
      count: 3,
      divine: '6 divine',
      second: '900 chaos',
      noDivineRate: false,
      unpriced: 1,
    });
    expect(salesKpiAll('poe2', rows)).toEqual({
      count: 3,
      divine: '6 divine',
      second: '300 exalted',
      noDivineRate: false,
      unpriced: 1,
    });
    const large = [row({ id: 'l1', chaosValue: 1_234_567 })];
    expect(salesKpiAll('poe2', large)).toMatchObject({
      divine: '8,230 divine',
      second: '411,522 exalted',
    });
  });

  it('a PoE2 window where nothing has a price names no amount, as in PoE1, never 0 divine', () => {
    const none = [row({ id: 'n1', chaosValue: null }), row({ id: 'n2', chaosValue: null })];
    const unpriced = { count: 2, divine: null, second: '—', noDivineRate: false, unpriced: 2 };
    expect(salesKpiAll('poe2', none)).toEqual(unpriced);
    expect(salesKpiAll('poe1', none)).toEqual(unpriced);
  });

  it('a sale price and its ask keep their hundredths', () => {
    const [cells] = saleRows(
      [
        row({
          id: 'h1',
          price: { amount: 137.5, currency: 'divine' },
          ask: { amount: 10.25, currency: 'divine', priceType: null, indexedAtMs: null },
        }),
      ],
      NOW,
    );
    expect([cells?.soldText, cells?.askText]).toEqual(['137.5 divine', '10.25 divine']);
  });

  it('a large price groups its digits', () => {
    const [cells] = saleRows(
      [row({ id: 'g1', price: { amount: 12_500, currency: 'exalted' } })],
      NOW,
    );
    expect(cells?.soldText).toBe('12,500 exalted');
  });
});
