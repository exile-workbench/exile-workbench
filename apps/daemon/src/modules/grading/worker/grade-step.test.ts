// @layer module. S18 R15-R22, AC16-AC19, AC21, AC22: step 4 over a temp data folder, a migrated state file and an export-pg stream, through real DuckDB.
import { describe, expect, it } from 'vitest';
import { TruthRuleSchema } from '@exile-workbench/pricing';
import { checkRow, type Row } from '../../../../test/grading-seed.ts';
import { OLD_STREAM } from './grade-step.ts';
import { graded, source } from './grade-step.testing.ts';

const HOUR = 3_600_000;
const RULE = TruthRuleSchema.parse({
  id: 'truth-rule-v1',
  game: 'poe2',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
  text: 'v1',
});
const VECTOR = JSON.stringify([{ id: 'explicit.a', text: '+# to Life', min: 30 }]);

const vanish = (
  prior: number,
  ask: number | null,
  at: { readonly vector?: string; readonly listing?: string } = {},
): Row => ({
  ts: 500,
  league: 'Dawn',
  listing_id: at.listing ?? `L${String(prior)}`,
  mod_vector: at.vector ?? VECTOR,
  prior_check_id: prior,
  check_id: prior,
  ask_amount: ask,
  ask_currency: 'chaos',
  ask_chaos: ask,
});

const run = (checkId: number, ts: number, listing: string): Row => ({
  check_id: checkId,
  ts,
  league: 'Dawn',
  listing_id: listing,
  kind: 'run',
  status: 'ok',
  verdict: null,
});

const sale = (
  listing: string,
  soldAt: number,
  at: { readonly currency?: string; readonly file?: string } = {},
): Row => ({
  listing_id: listing,
  league: 'Dawn',
  sold_at: soldAt,
  price_amount: 2,
  price_currency: at.currency ?? 'divine',
  item: '{}',
  result_index: 0,
  archive_file: at.file ?? 'sales/2026-10-01.jsonl',
  archive_offset: 0,
  archive_length: 1,
  first_seen: 0,
});

describe('gradeStep', () => {
  it("of an ok run with a band, insufficient_data, no-market, ok with no band, a refused row, another league's row and an answer_v 0 ok row with a band only the first is graded, byStatus reads ok 2, insufficient_data 1, no-market 1, refused 1, and exported reads 1", async () => {
    const checks = [
      checkRow({ ts: 1 }),
      checkRow({ ts: 2, status: 'insufficient_data', low: null }),
      checkRow({ ts: 3, status: 'no-market', low: null }),
      checkRow({ ts: 4, low: null }),
      checkRow({ ts: 5, status: null, low: null }),
      checkRow({ ts: 6, league: 'Standard' }),
      checkRow({ ts: 7, answerV: 0, rulesV: null }),
    ];
    const out = await graded(RULE, {
      price_checks: checks,
      market_vanishes: [1, 2, 3, 4, 5, 7].map((id) => vanish(id, 10)),
    });
    expect(out.window).toEqual({
      byStatus: { ok: 2, insufficient_data: 1, 'no-market': 1, refused: 1 },
      exported: 1,
    });
    const v = source(out, 'vanish');
    expect(v.pairs.map((p) => p.checkId)).toEqual([1]);
    expect(v.counts['noPrice']).toBe(5);
  });

  it("vanish rows at 10, 20 and 40 of the check's vector and one at 5 of another vector give one vanish pair of truth 20 and modVectorMismatch 1", async () => {
    const out = await graded(RULE, {
      price_checks: [checkRow({ ts: 1 })],
      market_vanishes: [
        vanish(1, 10, { listing: 'A' }),
        vanish(1, 20, { listing: 'B' }),
        vanish(1, 40, { listing: 'C' }),
        vanish(1, 5, { vector: '[]', listing: 'D' }),
      ],
    });
    const v = source(out, 'vanish');
    expect(v.pairs.map((p) => [p.checkId, p.truth, p.arm])).toEqual([[1, 20, 'rules-v1']]);
    expect(v.counts['modVectorMismatch']).toBe(1);
  });

  it('runs at t=1 and t=5 and a sale at t=4 grade the t=1 check, a sale with no earlier run counts unmatched, one whose newest run is no-market noPrice, one in no-such-currency unconverted, one whose archive_file starts export-pg/ exported', async () => {
    const out = await graded(RULE, {
      // One run per check (check_id is market_watch_runs' key): ids 1..6 in insertion order.
      price_checks: [
        checkRow({ ts: 1 }),
        checkRow({ ts: 5 }),
        checkRow({ ts: 5 }),
        checkRow({ ts: 2, status: 'no-market', low: null }),
        checkRow({ ts: 3 }),
        checkRow({ ts: 3 }),
      ],
      market_watch_runs: [
        run(1, 1, 'L1'),
        run(2, 5, 'L1'),
        run(3, 5, 'L2'),
        run(4, 2, 'L3'),
        run(5, 3, 'L4'),
        run(6, 3, 'L5'),
      ],
      merchant_sales: [
        sale('L1', 4),
        sale('L2', 4),
        sale('L3', 4),
        sale('L4', 4, { currency: 'no-such-currency' }),
        sale('L5', 4, { file: 'export-pg/merchant_sales/2026-10-01.jsonl' }),
      ],
    });
    const l = source(out, 'ledger');
    expect(l.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 300]]);
    expect(l.counts).toEqual({ exported: 1, unmatched: 1, noPrice: 1, unconverted: 1 });
  });

  it('two runs of one item hash with Note ~b/o 3 divine give one note pair from the later check at truth 450 with divine 150, and Note ~price 2 shard counts unconverted', async () => {
    const note = (n: string): string =>
      `Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n--------\nNote: ${n}`;
    const out = await graded(RULE, {
      price_checks: [
        checkRow({ ts: 1, hash: 'a', text: note('~b/o 3 divine'), divine: 100 }),
        checkRow({ ts: 2, hash: 'a', text: note('~b/o 3 divine'), divine: 150 }),
        checkRow({ ts: 3, hash: 'b', text: note('~price 2 shard') }),
      ],
    });
    const n = source(out, 'note');
    expect(n.pairs.map((p) => [p.checkId, p.truth])).toEqual([[2, 450]]);
    expect(n.counts['unconverted']).toBe(1);
  });

  it('M2 review C-W2: a rule whose sources lack note and harvest grades only vanish, ledger and old-note', async () => {
    const note = `Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n--------\nNote: ~b/o 3 divine`;
    const rule = TruthRuleSchema.parse({ ...RULE, sources: ['old-note', 'vanish', 'ledger'] });
    const out = await graded(rule, {
      price_checks: [checkRow({ ts: 1, hash: 'a', text: note, divine: 150 })],
    });
    expect([...new Set(out.sources.map((s) => s.source))]).toEqual([
      'old-note',
      'vanish',
      'ledger',
    ]);
  });

  it("an export-pg stream with two old checks of one key, a replay, an unparsable line and another league's row gives one old-note pair from the larger id, replays 1, unparsed 1, and one row.id in two lines takes part once, from the newer exportedAt", async () => {
    const text = (n: string): string =>
      [
        'Item Class: Rings',
        'Rarity: Rare',
        'Doom Loop',
        'Ruby Ring',
        '--------',
        'Item Level: 80',
        '--------',
        `Note: ${n}`,
      ].join('\r\n');
    const old = (
      id: number,
      n: string,
      extra: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      id,
      created_at: 1000 + id,
      league: 'Dawn',
      status: 200,
      answer_status: 'ok',
      replay_of: null,
      request: JSON.stringify({ itemText: text(n), purpose: 'panel' }),
      answer: JSON.stringify({
        price: { amount: 40, currency: 'chaos' },
        rates: { divine: 150, exalted: 2 },
      }),
      ...extra,
    });
    const line = (row: Record<string, unknown>, exportedAt = 1): string =>
      JSON.stringify({ v: 1, table: 'agent_price_items', exportedAt, row });
    const out = await graded(
      RULE,
      {},
      {
        [OLD_STREAM]: [
          line(old(10, '~b/o 1 divine')),
          line(old(11, '~b/o 9 divine'), 1),
          line(old(11, '~b/o 2 divine'), 2),
          line(old(12, '~b/o 5 divine', { replay_of: 11 })),
          '{"v":1,"table":"agent_price_items","exportedAt":1,"row":"not a row"}',
          line(old(13, '~b/o 7 divine', { league: 'Standard' })),
        ],
      },
    );
    const o = source(out, 'old-note');
    expect(o.arm).toBe('old-pricer');
    expect(o.pairs.map((p) => [p.checkId, p.truth])).toEqual([[11, 300]]);
    expect(o.counts).toMatchObject({ replays: 1, unparsed: 1 });
  });

  it('a harvest check with snapshots 49 h, 48 h and 1 h after it and one exactly 48 h before pairs with the 48 h-before ask, and with only the 49 h-before one counts stale 1', async () => {
    const t = 200 * HOUR;
    const harvest = (id: number, listing: string): string =>
      JSON.stringify({
        v: 1,
        table: 'agent_price_items',
        exportedAt: 1,
        row: {
          id,
          created_at: t,
          league: 'Dawn',
          status: 200,
          answer_status: 'ok',
          replay_of: null,
          request: JSON.stringify({
            purpose: 'harvest',
            item: {
              shape: 'trade2',
              listing: {
                id: listing,
                item: { frameType: 2, name: 'Doom Loop', baseType: 'Ruby Ring', ilvl: 80 },
              },
            },
          }),
          answer: JSON.stringify({
            price: { amount: 40, currency: 'chaos' },
            rates: { divine: 150, exalted: 2 },
          }),
        },
      });
    const snap = (listing: string, ts: number, amount: number): Row => ({
      ts,
      league: 'Dawn',
      listing_id: listing,
      origin: 'harvest',
      result_index: 0,
      price_amount: amount,
      price_currency: 'chaos',
      flags: '[]',
      mod_lines: '[]',
      archive_file: 'trade/2026-10-01.jsonl',
      archive_offset: 0,
      archive_length: 1,
    });
    const out = await graded(
      RULE,
      {
        listing_snapshots: [
          snap('L1', t + 49 * HOUR, 1),
          snap('L1', t + 48 * HOUR, 2),
          snap('L1', t + HOUR, 3),
          snap('L1', t - 48 * HOUR, 30),
          snap('L2', t - 49 * HOUR, 30),
        ],
      },
      { [OLD_STREAM]: [harvest(1, 'L1'), harvest(2, 'L2')] },
    );
    const h = source(out, 'harvest');
    expect(h.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 30]]);
    expect(h.counts['stale']).toBe(1);
  });
});
