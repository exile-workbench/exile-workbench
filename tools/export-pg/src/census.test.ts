// @layer unit. S11 R22, AC23: the census over the fixture answers per-table counts, S13 R20's counts and S11's own counts, every statement a SELECT, absent tables recorded as absent, no store opened.
// S36 AC15 (R14): --census --game poe1 prints the stash, excluded-item and old price_checks counts, opens no store, writes no file.
import { describe, expect, it } from 'vitest';
import { createFakeMono } from '../test/fake-mono.ts';
import { createFakePg, oldPoe2Tables } from '../test/fake-pg.ts';
import { parseJsonText } from '@exile-workbench/contracts';
import { createTestStore, exportPgFolders } from '@exile-workbench/store/testing';
import { poe1World } from '../test/poe1-world.ts';
import { poe1Queries, runCensus, s11Queries, S13_QUERIES, sizeQuery } from './census.ts';
import { main } from './main.ts';
import { openPgPort } from './pg/client.ts';

const textOf = (name: string): string => {
  const query = [...S13_QUERIES, ...s11Queries()].find((q) => q.name === name);
  if (query === undefined) {
    throw new Error(`no census query ${name}`);
  }
  return query.text;
};

describe('census', () => {
  it("over the fixture it prints one line with per table count, min and max time and size, S13 R20's counts, the distinct purpose and answer_status values, the old price_checks count, null raw listing rows, excluded sold_at stamps and merchant_sales rows R15 skips, and opens no store", async () => {
    const selects = {
      [textOf('agent_items_with_rung_totals')]: [{ agent_items_with_rung_totals: '0' }],
      [textOf('purposes')]: [
        { purpose: 'agent', n: '1' },
        { purpose: 'panel', n: '8' },
      ],
      [textOf('answer_statuses')]: [
        { answer_status: 'insufficient_data', n: '1' },
        { answer_status: 'no-market', n: '1' },
        { answer_status: 'no-mods', n: '1' },
        { answer_status: 'no_market', n: '1' },
        { answer_status: 'ok', n: '3' },
        { answer_status: null, n: '2' },
      ],
      [textOf('excluded_stamps')]: [{ excluded_stamps: '0' }],
      [textOf('sales_skipped')]: [{ sales_skipped: '1' }],
      [sizeQuery('agent_price_items', { partitioned: false })]: [{ bytes: '16384' }],
    };
    const fake = createFakePg(oldPoe2Tables(), { selects });
    const opened = await openPgPort({
      client: fake.factory,
      clocks: createFakeMono(),
      connectTimeoutMs: 10_000,
    });
    if (!opened.ok) {
      throw new Error(opened.error.detail);
    }
    const census = await runCensus(opened.value);
    await opened.value.close();

    expect(JSON.stringify(census)).not.toContain('\n');
    expect(census['v']).toBe(1);
    expect(census['tables']).toContainEqual({
      table: 'agent_price_items',
      count: 9,
      minTime: 1_793_000_000_000,
      maxTime: 1_793_000_480_000,
      bytes: 16_384,
    });
    expect(census['s13']).toMatchObject({
      agent_items_with_rung_totals: 0,
      price_checks_with_rung_totals: 'absent',
      suggest_steps: 'absent',
      mod_liquidity_rows: 'absent',
    });
    expect(census).toMatchObject({
      purposes: [
        { value: 'agent', n: 1 },
        { value: 'panel', n: 8 },
      ],
      answer_statuses: [
        { value: 'insufficient_data', n: 1 },
        { value: 'no-market', n: 1 },
        { value: 'no-mods', n: 1 },
        { value: 'no_market', n: 1 },
        { value: 'ok', n: 3 },
        { value: null, n: 2 },
      ],
      old_price_checks: 'absent',
      raw_null: 'absent',
      excluded_stamps: 0,
      sales_skipped: 1,
    });
    expect(textOf('excluded_stamps')).toContain('1786477038024');
    expect(fake.sent.every((text) => /^(?:SELECT|SET|BEGIN|ROLLBACK)\b/u.test(text))).toBe(true);
    expect(fake.sent.some((text) => text.includes('price_checks'))).toBe(false);
    expect(sizeQuery('listing_snapshots', { partitioned: true })).toBe(
      `SELECT sum(pg_total_relation_size(relid)) AS bytes FROM pg_partition_tree('"listing_snapshots"')`,
    );
    // runCensus takes the port alone: there is no store to open.
    expect(runCensus).toHaveLength(1);
  });
});

const poe1TextOf = (name: string): string => {
  const query = poe1Queries().find((q) => q.name === name);
  if (query === undefined) {
    throw new Error(`no PoE1 census query ${name}`);
  }
  return query.text;
};

describe('census poe1', () => {
  it("--census --game poe1 prints S11's counts plus stash snapshots open hidden and closed, excluded items, the old price_checks count with its ts range, and opens no store and writes no file", async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: Date.UTC(2026, 10, 1, 12) });
    const w = poe1World(h, {
      selects: {
        [poe1TextOf('stash_snapshots_by_state')]: [{ open: '1', hidden: '1', closed: '78' }],
        [poe1TextOf('excluded_items')]: [{ excluded_items: '2' }],
        [poe1TextOf('price_checks_range')]: [
          { price_checks_range: '2', first_ts: '1791021600000', last_ts: '1793523600000' },
        ],
      },
    });
    const opened = { stores: 0 };
    const deps = {
      ...w.deps,
      openStore: async (...args: Parameters<typeof w.deps.openStore>) => {
        opened.stores += 1;
        return w.deps.openStore(...args);
      },
    };
    expect(
      await main(
        ['--game', 'poe1', '--data-dir', 'C:/data', '--pg-password-file', 'C:/pw.txt', '--census'],
        deps,
      ),
    ).toBe(0);
    expect(opened.stores).toBe(0);
    expect(h.archive.counts().appends).toBe(0);
    expect(w.images.files.size).toBe(0);
    expect(w.out).toHaveLength(1);
    const census: unknown = parseJsonText(w.out[0] ?? '');
    expect(census).toMatchObject({
      ok: true,
      value: {
        v: 1,
        stash_snapshots_by_state: { open: 1, hidden: 1, closed: 78 },
        excluded_items: 2,
        price_checks_range: { count: 2, first_ts: 1_791_021_600_000, last_ts: 1_793_523_600_000 },
      },
    });
    // S11's own counts are there too (the fake answers none of them: null).
    expect(w.out[0]).toContain('"sales_skipped"');
    expect(w.fake.sent).toContain(poe1TextOf('stash_snapshots_by_state'));
    await h.store.close();
  });
});
