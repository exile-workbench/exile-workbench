// @layer module. S11 AC28 (S13 AC21): S13's drain over the price_checks rows S11's import op writes from the old fixture's agent_price_items.
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- the store's durable writer and the drain hop one real macrotask (S5 AC54, S13 R41)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import type { LearnReport, LiquidityStore, OldRow } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { migrationFolders } from '../../migration-folders.ts';
import { createDrain } from './drain.ts';
import { STORE_LEARNER } from './parse-run.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const TABLE = 'agent_price_items';

const FixtureSchema = z.object({
  tables: z.object({
    [TABLE]: z.object({ rows: z.array(z.record(z.string(), z.json())) }),
  }),
});

const fixtureRows = (): readonly OldRow[] => {
  const text = readFixture('tools/export-pg/test/fixtures/old-poe2/tables.json');
  const parsed = parseJson(text, FixtureSchema, 'old-poe2 tables');
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  return parsed.value.tables[TABLE].rows;
};

/** Lets the writer and the drain run: their paced pauses on the fake clock, their real macrotask hops. */
const settle = async <T>(t: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 2000 && !state.done; i += 1) {
    await t.mono.advanceAsync(100);
    await nextMacrotask();
  }
  return pending;
};

const drainedTo = (t: TestStore, checkId: number): boolean => {
  const progress = t.store.liquidity.progress();
  return progress.ok && progress.value.lastCheckId >= checkId;
};
/** The fixture's rows as S11 writes them: the archive lines first, then one import op over their refs. */
const importFixture = async (t: TestStore): Promise<void> => {
  const rows = fixtureRows();
  const texts = rows.map((row) => JSON.stringify({ v: 1, table: TABLE, exportedAt: NOON, row }));
  const appended = await settle(
    t,
    t.store.exportPg.appendLines(TABLE, texts, new AbortController().signal),
  );
  if (!appended.ok) {
    throw new Error(appended.error.detail);
  }
  const lines = rows.map((row, i) => {
    const ref = appended.value[i];
    if (ref === undefined) {
      throw new Error(`line ${String(i)} has no ref`);
    }
    return { row, ref };
  });
  const last = rows.at(-1);
  const answer = await settle(
    t,
    t.store.exportPg.importPage({
      table: TABLE,
      target: 'price_checks',
      game: 'poe2',
      lines,
      ownKeys: new Set(),
      watermark: { id: Number(last?.['id']), ts: last?.['created_at'] ?? null },
      exportedAt: NOON,
    }),
  );
  if (answer.kind !== 'ok') {
    throw new Error(JSON.stringify(answer));
  }
  expect(answer.report.inserted).toEqual({ price_checks: 4 });
};

describe('liquidity over export-pg rows', () => {
  it('the drain consumes the 4 exported price_checks runs of the fixture as unreadable or learned with 0 samples and writes 0 liquidity_samples rows', async () => {
    const t = createTestStore({ folders: migrationFolders(), now: NOON });
    await importFixture(t);

    // The real store's learn, its reports kept: every liquidity_samples row a learn writes is counted in its report.
    const reports: LearnReport[] = [];
    const liquidity: Pick<LiquidityStore, 'progress' | 'learn' | 'consume'> = {
      progress: () => t.store.liquidity.progress(),
      learn: async (run, ctx) => {
        const learned = await t.store.liquidity.learn(run, ctx);
        if (learned.ok) {
          reports.push(learned.value);
        }
        return learned;
      },
      consume: async (entry) => t.store.liquidity.consume(entry),
    };
    const drain = createDrain({
      reads: t.store.reads,
      liquidity,
      learner: STORE_LEARNER,
      yieldMacrotask: async () => nextMacrotask(),
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    });
    drain.trigger();
    // The drain never awaits from trigger: the clock and the macrotasks run until it has consumed check 4.
    for (let i = 0; i < 2000 && !drainedTo(t, 4); i += 1) {
      await t.mono.advanceAsync(100);
      await nextMacrotask();
    }
    await drain.stop();

    const progress = t.store.liquidity.progress();
    expect(progress.ok).toBe(true);
    const unreadable = progress.ok ? progress.value.unreadable : -1;
    expect(unreadable + reports.length).toBe(4);
    expect(progress).toMatchObject({ ok: true, value: { lastCheckId: 4 } });
    expect(reports.reduce((n, report) => n + report.samples + report.rebases.length, 0)).toBe(0);
    expect(drain.status()).toEqual({ backlog: 0, unreadable, stuck: null });
    expect(t.store.liquidity.view('Rise of the Abyssal', 'Ring')).toEqual({
      ok: true,
      value: new Map(),
    });
    await t.store.close();
  });
});
