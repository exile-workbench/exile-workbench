// @layer module. S30 R9, AC10, D-S30P-7: step 4 for PoE1 over a migrated state file through real DuckDB: one listing once across both vanish tables, and the state M3b ships.
// eslint-disable-next-line no-restricted-imports -- the step reads a temp data folder the test builds (S18 constraints)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TruthRuleSchema } from '@exile-workbench/pricing';
import { createNodeArchiveFs, openDuckDb, openReadConnection } from '@exile-workbench/store/duckdb';
import { checkRow, seedState, type Row } from '../../../../test/grading-seed.ts';
import { gradeStep } from './grade-step.ts';

const LEAGUE = 'Mercenaries';
const RULE = TruthRuleSchema.parse({
  id: 'truth-rule-v1',
  game: 'poe1',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'ledger', 'note'],
  text: 'v1',
});
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => Date.UTC(2026, 10, 30),
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: (fn: () => void) => {
    fn();
    return () => undefined;
  },
} as const;
const VECTOR = JSON.stringify([{ id: 'explicit.a', text: '+# to Life', min: 30 }]);

/** A PoE1 check of one query: a divine rate, no exalted one. */
const check = (
  ts: number,
  query: string,
  over: Pick<Parameters<typeof checkRow>[0], 'hash' | 'text'> = {},
): Row => ({
  ...checkRow({ ...over, ts, league: LEAGUE, rulesV: 2 }),
  answer: JSON.stringify({
    band: { low: 40, high: 80 },
    rates: { divine: 200 },
    modVector: [{ id: 'explicit.a', text: '+# to Life', min: 30 }],
    queryId: query,
  }),
});

const market = (listing: string, prior: number, ask: number): Row => ({
  ts: 500,
  league: LEAGUE,
  listing_id: listing,
  mod_vector: VECTOR,
  prior_check_id: prior,
  check_id: prior,
  ask_amount: ask,
  ask_currency: 'chaos',
  ask_chaos: ask,
});

const scan = (listing: string, query: string, ask: number): Row => ({
  vanished_at_ms: 900,
  league: LEAGUE,
  listing_id: listing,
  query_id: query,
  scan_run_id: 1,
  last_seen_at_ms: 800,
  ask_amount: ask,
  ask_currency: 'chaos',
});

const mine = (listing: string): Row => ({
  league: LEAGUE,
  listing_id: listing,
  account: 'Seller1#0001',
  first_seen_ms: 1,
  last_seen_ms: 2,
});

const sale = (listing: string): Row => ({
  listing_id: listing,
  league: LEAGUE,
  sold_at: 950,
  price_amount: 2,
  price_currency: 'divine',
  item: '{}',
  result_index: 0,
  archive_file: 'sales/2026-11-29.jsonl',
  archive_offset: 0,
  archive_length: 1,
  first_seen: 0,
});

type Run = Awaited<ReturnType<typeof gradeStep>>;

const graded = async (rows: Readonly<Record<string, readonly Row[]>>): Promise<Run> => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-grade-step-poe1-'));
  try {
    const conn = openReadConnection(seedState(dataDir, rows), clocks, silent);
    const db = await openDuckDb({ tempDir: join(dataDir, 'duck') });
    if (!conn.ok || !db.ok) {
      throw new Error('open failed');
    }
    try {
      const archiveRoot = join(dataDir, 'archive', 'poe1');
      return await gradeStep({
        game: 'poe1',
        db: db.value,
        conn: conn.value,
        league: LEAGUE,
        rule: RULE,
        archiveRoot,
        fs: createNodeArchiveFs(archiveRoot),
        clocks,
        yieldMacrotask: async () => Promise.resolve(),
      });
    } finally {
      db.value.close();
      conn.value.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
};

const sourceOf = (run: Run, name: string) =>
  run.sources.flatMap((s) => ('pairs' in s && s.source === name ? [s] : []))[0];

describe('PoE1 grade step', () => {
  it('a PoE1 fixture file holding the same listing in market_vanishes and scan_vanishes counts it once in the vanish truth, a scan vanish pairs with the newest graded PoE1 check before it whose answer carries its query id, and the vanish counts name the rows used per table', async () => {
    const run = await graded({
      price_checks: [check(100, 'q1'), check(200, 'q1'), check(300, 'q2'), check(950, 'q1')],
      // L1 in both tables: its market row alone is used, so the truth is not pulled to the scan ask of 1000.
      market_vanishes: [market('L1', 1, 30)],
      scan_vanishes: [scan('L1', 'q1', 1000), scan('L2', 'q1', 50), scan('L3', 'q9', 70)],
    });
    const vanish = sourceOf(run, 'vanish');
    expect(vanish?.pairs.map((p) => [p.checkId, p.truth, p.arm])).toEqual([
      [1, 30, 'rules-v2'],
      [2, 50, 'rules-v2'],
    ]);
    expect(vanish?.counts).toEqual({
      modVectorMismatch: 0,
      unconverted: 0,
      noPrice: 0,
      market: 1,
      scan: 1,
      scanUnpaired: 1,
    });
    expect([...new Set(run.sources.map((s) => s.source))]).toEqual(['vanish', 'ledger', 'note']);
  });

  it('the state M3b ships: with no market vanish and no market-watch run 21 scan vanishes over 21 graded checks give 21 vanish pairs with market 0 and scan 21, and every sale counts unmatched', async () => {
    const n = [...Array.from({ length: 21 }).keys()];
    const run = await graded({
      price_checks: n.map((i) => check(100 + i, `q${String(i)}`)),
      scan_vanishes: n.map((i) => scan(`L${String(i)}`, `q${String(i)}`, 10 + i)),
      merchant_sales: [sale('L0'), sale('M1')],
    });
    const vanish = sourceOf(run, 'vanish');
    expect(vanish?.pairs.map((p) => [p.checkId, p.truth])).toEqual(n.map((i) => [i + 1, 10 + i]));
    expect(vanish?.counts).toMatchObject({ market: 0, scan: 21, scanUnpaired: 0 });
    const ledger = sourceOf(run, 'ledger');
    expect([ledger?.pairs, ledger?.counts]).toEqual([
      [],
      { exported: 0, unmatched: 2, noPrice: 0, unconverted: 0 },
    ]);
    expect(run.absentTables).toEqual([]);
  });

  it("the user's own listing at our band low of 40, vanished from their search, is no truth, and a stranger's at the same ask is", async () => {
    const own = await graded({
      price_checks: [check(100, 'q1')],
      my_listings: [mine('L1')],
      scan_vanishes: [scan('L1', 'q1', 40)],
    });
    expect(sourceOf(own, 'vanish')?.pairs).toEqual([]);
    expect(sourceOf(own, 'vanish')?.counts).toMatchObject({ scan: 0, scanUnpaired: 0 });

    const stranger = await graded({
      price_checks: [check(100, 'q1')],
      my_listings: [mine('L1')],
      scan_vanishes: [scan('L2', 'q1', 40)],
    });
    expect(sourceOf(stranger, 'vanish')?.pairs.map((p) => [p.low, p.truth])).toEqual([[40, 40]]);
  });

  it('a listing two queries hold, vanished first under the one no check names, pairs once under the other, and no pair counts it twice', async () => {
    const run = await graded({
      price_checks: [check(100, 'q1')],
      scan_vanishes: [
        { ...scan('L1', 'q9', 50), vanished_at_ms: 800 },
        { ...scan('L1', 'q1', 50), vanished_at_ms: 900 },
        { ...scan('L1', 'q8', 50), vanished_at_ms: 950 },
      ],
    });
    const vanish = sourceOf(run, 'vanish');
    expect(vanish?.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 50]]);
    expect(vanish?.counts).toMatchObject({ scan: 1, scanUnpaired: 0 });
  });

  it("a note at an earlier check's band low of 40 chaos, no exalted rate held, is our answer copied back: echo, no pair, and one at another ask is a pair", async () => {
    const noted = (ask: number) => ({
      hash: 'i1',
      text: `Rarity: Rare\nNote: ~price ${String(ask)} chaos`,
    });
    const run = await graded({
      price_checks: [check(100, 'q1', { hash: 'i1' }), check(200, 'q2', noted(40))],
    });
    expect(sourceOf(run, 'note')).toMatchObject({ pairs: [], counts: { echo: 1 } });

    const other = await graded({
      price_checks: [check(100, 'q1', { hash: 'i1' }), check(200, 'q2', noted(55))],
    });
    expect(sourceOf(other, 'note')?.pairs.map((p) => [p.checkId, p.truth])).toEqual([[2, 55]]);
  });

  it('a sale after a market-watch run of its listing pairs with that run, whose check holds no exalted rate', async () => {
    const run = await graded({
      price_checks: [check(100, 'q1')],
      market_watch_runs: [
        {
          check_id: 1,
          ts: 100,
          league: LEAGUE,
          listing_id: 'L0',
          kind: 'cold-start',
          status: 'ok',
          verdict: 'ok',
        },
      ],
      merchant_sales: [sale('L0')],
    });
    expect(sourceOf(run, 'ledger')?.pairs.map((p) => [p.checkId, p.truth])).toEqual([[1, 400]]);
  });

  it('with no scan row either the vanish source holds 0 pairs and the step still answers its three sources', async () => {
    const run = await graded({ price_checks: [check(100, 'q1')] });
    expect(run.sources.map((s) => [s.source, s.arm, 'pairs' in s && s.pairs.length])).toEqual([
      ['vanish', 'rules-v2', 0],
      ['ledger', 'rules-v2', 0],
      ['note', 'rules-v2', 0],
    ]);
    expect(run.window).toEqual({ byStatus: { ok: 1 }, exported: 0 });
  });
});
