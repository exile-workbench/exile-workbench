// The PoE1 run world of the tool's module tests (S36): main over the fake old PoE1 database and a test store, the stash header answers computed from the fixture as PostgreSQL would.
import { z } from 'zod';
import { parseJson, type LeagueId } from '@exile-workbench/contracts';
import { isShownItem } from '@exile-workbench/store';
import type { TestStore } from '@exile-workbench/store/testing';
import { vi } from 'vitest';
import { createMemoryImageFs, type MemoryImageFs } from '../src/images/png.ts';
import { main, type MainDeps } from '../src/main.ts';
import { openPgPort } from '../src/pg/client.ts';
import { SOURCE_QUERIES } from '../src/pg/guard.ts';
import { STASH_HEADERS_SQL } from '../src/run/export-stash.ts';
import { createFakeMono } from './fake-mono.ts';
import { createFakePg, type FakePg, type FakeTables } from './fake-pg.ts';
import oldPoe1 from './fixtures/old-poe1/tables.json' with { type: 'json' };

export const DATA_DIR = 'C:/data';
const ARGS = ['--data-dir', DATA_DIR, '--pg-password-file', 'C:/pw.txt'] as const;

/** The old-poe1 fixture (SOURCE.md beside it). */
export const oldPoe1Tables = (): FakeTables => oldPoe1;

type Row = Readonly<Record<string, unknown>>;

const rowsOf = (tables: FakeTables, table: string): readonly Row[] =>
  tables.tables[table]?.rows ?? [];

/** STASH_HEADERS_SQL's answer over the fixture, as the driver hands it. */
const stashHeaders = (tables: FakeTables): readonly Row[] => {
  const items = rowsOf(tables, 'stash_snapshot_items');
  return rowsOf(tables, 'stash_snapshots')
    .toSorted((a, b) => Number(a['id']) - Number(b['id']))
    .map((s) => ({
      id: s['id'],
      league: s['league'],
      taken_at_ms: s['taken_at_ms'],
      complete: s['complete'],
      closed_ms: s['closed_ms'],
      hidden_at_ms: s['hidden_at_ms'],
      has_items: items.some((i) => i['snapshot_id'] === s['id'] && isShownItem(i)),
    }));
};

export type Poe1World = {
  readonly h: TestStore;
  readonly fake: FakePg;
  readonly images: MemoryImageFs;
  readonly out: string[];
  readonly err: string[];
  readonly deps: MainDeps;
};

/** A world whose wall clock reads `wall` (the store's own when absent). */
export const poe1World = (
  h: TestStore,
  opts: {
    readonly tables?: FakeTables;
    readonly wall?: number;
    /** The image folder of an earlier run, for --verify-only. */
    readonly images?: MemoryImageFs;
    /** The export-pg facade main sees, the store's own when absent. */
    readonly exportPg?: (own: TestStore['store']['exportPg']) => TestStore['store']['exportPg'];
    /** More SELECT answers by text (census queries). */
    readonly selects?: Readonly<Record<string, readonly Row[]>>;
  } = {},
): Poe1World => {
  const tables = opts.tables ?? oldPoe1Tables();
  const fake = createFakePg(tables, {
    selects: {
      [SOURCE_QUERIES.database]: [{ name: 'apt_archive' }],
      [STASH_HEADERS_SQL]: stashHeaders(tables),
      ...opts.selects,
    },
  });
  const images = opts.images ?? createMemoryImageFs();
  const out: string[] = [];
  const err: string[] = [];
  const { wall } = opts;
  const deps: MainDeps = {
    openStore: async () =>
      Promise.resolve({
        ok: true,
        value: {
          ...h.store,
          exportPg: opts.exportPg?.(h.store.exportPg) ?? h.store.exportPg,
          heldLock: () => ({ enlist: () => null }),
          settingsHandle: () => h.store.settings,
          close: async () => Promise.resolve(),
        },
      }),
    openPg: async () =>
      openPgPort({ client: fake.factory, clocks: createFakeMono(), connectTimeoutMs: 10_000 }),
    readFile: async () => Promise.resolve('pw\n'),
    imageFs: images,
    clocks: {
      nowMs: () => wall ?? h.wall.nowMs(),
      monoMs: () => h.mono.monoMs(),
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: (fn, ms) => h.mono.setTimeout(fn, ms),
    },
    setPriority: () => undefined,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  return { h, fake, images, out, err, deps };
};

/** Lets the store's writer and the pacer run on the fake clock; vi.waitFor polls on real timers, so the real macrotask hops run between fake advances. */
export const settleOn = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  await vi.waitFor(
    async () => {
      await h.mono.advanceAsync(100);
      if (!state.done) {
        throw new Error('the run is still going');
      }
    },
    { timeout: 30_000, interval: 0 },
  );
  return pending;
};

/** One `--game poe1` run of main with `extra` flags. */
export const runPoe1 = async (w: Poe1World, extra: readonly string[] = []): Promise<0 | 1 | 2> =>
  settleOn(w.h, main([...ARGS, '--game', 'poe1', ...extra], w.deps));

type Counts = Readonly<Record<string, number>>;

export type ReportTable = {
  readonly table: string;
  readonly inserted: Counts;
  readonly kept: Counts;
  readonly skipped: Counts;
};

export type Report = {
  readonly exit: number;
  readonly next: string | null;
  readonly game?: string | undefined;
  readonly tables: readonly ReportTable[];
  readonly targets: readonly { readonly target: string; readonly state: string }[];
};

const counts = z.record(z.string(), z.number());

const ReportSchema: z.ZodType<Report> = z.looseObject({
  exit: z.number(),
  next: z.string().nullable(),
  game: z.string().optional(),
  tables: z.array(
    z.looseObject({ table: z.string(), inserted: counts, kept: counts, skipped: counts }),
  ),
  targets: z.array(z.looseObject({ target: z.string(), state: z.string() })),
});
/** The run's one report line. */
export const reportOf = (w: Poe1World): Report => {
  const parsed = parseJson(w.out.at(-1) ?? '', ReportSchema, 'report');
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  return parsed.value;
};

/** One table's line of the report. */
export const tableOf = (report: Report, table: string): ReportTable | undefined =>
  report.tables.find((t) => t.table === table);

/** A closed complete walk the store wrote at `takenAtMs`, one item; the wall clock is left at `takenAtMs + 1`. */
export const seedWalk = async (
  h: TestStore,
  at: { readonly league: LeagueId; readonly takenAtMs: number },
): Promise<void> => {
  h.wall.set(at.takenAtMs);
  const opened = await settleOn(h, h.store.stash.openSnapshot(at.league, at.takenAtMs));
  if (!opened.ok) {
    throw new Error(JSON.stringify(opened.error));
  }
  await settleOn(
    h,
    h.store.stash.writeTabItems(opened.value, 'tab-new', [
      {
        itemId: 'new-1',
        typeLine: 'Chaos Orb',
        baseType: 'Chaos Orb',
        name: '',
        frameType: 5,
        stackSize: 1,
        ilvl: 0,
        unitChaos: 1,
        matchKind: 'exact',
      },
    ]),
  );
  const closed = await settleOn(
    h,
    h.store.stash.closeSnapshot(opened.value, {
      complete: true,
      tabsWalked: 1,
      closedAtMs: at.takenAtMs + 1,
      passAtMs: null,
      totalChaos: 1,
      divineChaos: 150,
    }),
  );
  if (!closed.ok) {
    throw new Error(JSON.stringify(closed.error));
  }
  h.wall.set(at.takenAtMs + 1);
};
