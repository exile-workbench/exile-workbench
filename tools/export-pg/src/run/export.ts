// The export loop (S11 R6-R8, R7a, R11, R14-R17): per map table, the stream's lines past the watermark imported again, then keyset pages each written as images, lines, one op; a full table's row whose newest line already holds it keeps that line (D-S11-16). A PoE1 run's stash snapshots go 20 a page with their item rows, under one retention judgement per run (S36 R8).
import type { Game } from '@exile-workbench/contracts';
import type { ExportLine, ExportPgStore, Watermark } from '@exile-workbench/store';
import { ensureImage, type ImageFs } from '../images/png.ts';
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import { exportLine } from '../map/line.ts';
import type { Pacer } from '../pace.ts';
import { PgRefused, type PgPort, type PgRow } from '../pg/port.ts';
import { createPager } from '../pg/pager.ts';
import { firstAfter, PAGE_BYTES, quoteIdent } from '../pg/sql.ts';
import { stashPages, type Poe1Run, type StashPart } from './export-stash.ts';
import { heldLines, heldRef, type HeldLines } from './held-lines.ts';
import { idOf, replayStream } from './replay.ts';
import { TableTally, type TableRun } from './table-tally.ts';

type Refused = { readonly table: string; readonly firstKey: string; readonly error: string };

export type ExportResult = {
  readonly tables: readonly TableRun[];
  readonly images: {
    readonly referenced: number;
    readonly written: number;
    readonly failed: number;
  };
  readonly refused: Refused | null;
  /** R19: `[league, listing_id, sold_at]` of every stamp this run added. */
  readonly stamps: readonly (readonly JsonValue[])[];
  readonly stopped: 'retryable' | 'archive' | 'pg' | 'aborted' | null;
  readonly detail: string | null;
};

export type ExportDeps = {
  readonly pg: PgPort;
  readonly store: ExportPgStore;
  readonly plan: readonly PlannedTable[];
  readonly images: { readonly fs: ImageFs; readonly dir: string };
  readonly pacer: Pacer;
  readonly clocks: { readonly nowMs: () => number };
  readonly yieldMacrotask: () => Promise<void>;
  readonly signal: AbortSignal;
  /** S36 R1: the game the run exports; its asks get this game's run ids (R5). */
  readonly game: Game;
  /** S36: a PoE1 run's wall-clock reading (S11 R25) and the store's held snapshots; absent = S11's PoE2 run. */
  readonly poe1?: Poe1Run;
  /** A page's byte budget (R7), PAGE_BYTES when absent; tests run rows of several MB under a small one. */
  readonly pageBytes?: number;
};

type Stop = { readonly stopped: NonNullable<ExportResult['stopped']>; readonly detail: string };

class Stopped extends Error {
  public readonly stop: Stop;

  public constructor(stop: Stop) {
    super(`${stop.stopped}: ${stop.detail}`);
    this.name = 'Stopped';
    this.stop = stop;
  }
}

/** A Node system error: its `code` is `E` and capitals. */
const isIoError = (error: unknown): error is Error =>
  error instanceof Error &&
  'code' in error &&
  typeof error.code === 'string' &&
  /^E[A-Z]+$/u.test(error.code);

/** The run's state across tables: the own keys (R15), the image counts and the first refusal. */
class RunState {
  public readonly deps: ExportDeps;
  public readonly ownKeys = new Set<string>();
  private refusedOp: Refused | null = null;
  private dirReady = false;
  private readonly counts = { referenced: 0, written: 0, failed: 0 };
  public readonly stamps: (readonly JsonValue[])[] = [];

  public constructor(deps: ExportDeps) {
    this.deps = deps;
  }

  /** R9: a fresh data folder has no vision/poe2, made once before the first image. */
  public async imageDir(): Promise<void> {
    if (!this.dirReady) {
      await this.deps.images.fs.makeDir(this.deps.images.dir);
      this.dirReady = true;
    }
  }

  public noteImage(outcome: 'present' | 'written' | 'mismatch'): void {
    this.counts.referenced += 1;
    this.counts.written += Number(outcome === 'written');
    this.counts.failed += Number(outcome === 'mismatch');
  }

  public refuse(refused: Refused): void {
    this.refusedOp ??= refused;
  }

  public result(tables: readonly TableRun[], stop: Stop | null): ExportResult {
    return {
      tables,
      images: { ...this.counts },
      refused: this.refusedOp,
      stamps: this.stamps,
      stopped: stop?.stopped ?? null,
      detail: stop?.detail ?? null,
    };
  }
}

type Page = {
  readonly lines: readonly ExportLine[];
  readonly exportedAt: number;
  readonly tally: TableTally;
  readonly stash?: StashPart;
};

/** R15: every key of the snapshot's my_listings, read from PG whether or not its import landed. */
const readOwnKeys = async (run: RunState): Promise<void> => {
  const listings = run.deps.plan.find((p) => p.target === 'my_listings' && p.state === 'present');
  if (listings === undefined) {
    return;
  }
  for await (const { key } of run.deps.pg.keys(listings)) {
    run.ownKeys.add(JSON.stringify(key));
  }
};

const watermarkOf = (t: PlannedTable, last: ExportLine | undefined): Watermark | null => {
  const id = last === undefined ? null : idOf(last.row);
  if (t.mode !== 'append' || last === undefined || id === null) {
    return null;
  }
  return { id, ts: t.time === null ? null : (last.row[t.time] ?? null) };
};

/** R17: one op, its answer folded into the tally. A refused op ends the table, a retryable one the run. */
const importLines = async (
  run: RunState,
  t: PlannedTable,
  page: Page,
): Promise<'ok' | 'refused'> => {
  const watermark = watermarkOf(t, page.lines.at(-1));
  const answer = await run.deps.store.importPage({
    table: t.table,
    target: t.target,
    lines: page.lines,
    ownKeys: run.ownKeys,
    watermark,
    exportedAt: page.exportedAt,
    game: run.deps.game,
    ...(page.stash === undefined ? {} : { stash: page.stash }),
  });
  if (answer.kind === 'retryable') {
    throw new Stopped({
      stopped: 'retryable',
      detail: `${answer.error.code}: ${answer.error.detail}`,
    });
  }
  if (answer.kind === 'refused') {
    run.refuse({ table: answer.table, firstKey: answer.firstKey, error: answer.error });
    return 'refused';
  }
  page.tally.add(answer.report);
  run.stamps.push(...answer.report.stamps);
  page.tally.noteWatermark(watermark);
  return 'ok';
};

/** R7a: the stream's lines past the watermark, in the budget's pieces, each one op. */
const replayOf = async (
  run: RunState,
  t: PlannedTable,
  at: { readonly tally: TableTally; readonly watermarkId: number | null },
): Promise<{ readonly lastId: number | null; readonly refused: boolean }> => {
  const replayed = await replayStream({
    store: run.deps.store,
    table: t.table,
    watermarkId: at.watermarkId,
    budget: run.deps.pageBytes ?? PAGE_BYTES,
    importPiece: async (piece) => importLines(run, t, { ...piece, tally: at.tally }),
  });
  if (!replayed.ok) {
    throw new Stopped({ stopped: 'archive', detail: `${t.table}: ${replayed.error}` });
  }
  return replayed.value;
};

/** R9: each png of the page present under its hash before the page's lines. */
const pageImages = async (
  run: RunState,
  t: PlannedTable,
  rows: readonly PgRow[],
): Promise<void> => {
  for (const row of rows) {
    const id = idOf(row.row);
    if (row.png !== null && id !== null) {
      await run.imageDir();
      const outcome = await ensureImage({
        fs: run.deps.images.fs,
        dir: run.deps.images.dir,
        png: row.png,
        fetch: async () => run.deps.pg.png(t, id),
        pacer: run.deps.pacer,
      });
      run.noteImage(outcome);
    }
  }
};

/** R6: the page's new lines appended and paced; nothing to append moves no byte. */
const appendTexts = async (
  run: RunState,
  t: PlannedTable,
  texts: readonly string[],
): Promise<readonly ExportLine['ref'][]> => {
  if (texts.length === 0) {
    return [];
  }
  const appended = await run.deps.store.appendLines(t.table, texts, run.deps.signal);
  if (!appended.ok) {
    throw new Stopped({ stopped: 'archive', detail: appended.error.detail });
  }
  await run.deps.pacer.take(texts.reduce((n, text) => n + Buffer.byteLength(text, 'utf8') + 1, 0));
  return appended.value;
};

/** R8: one page as its images, its lines, then one op. D-S11-16: a full table's row whose newest line holds it keeps that line's ref, appended never again. */
const writePage = async (
  run: RunState,
  t: PlannedTable,
  page: {
    readonly rows: readonly PgRow[];
    readonly tally: TableTally;
    readonly held: HeldLines | null;
    readonly stash?: StashPart;
  },
): Promise<'ok' | 'refused'> => {
  await pageImages(run, t, page.rows);
  const exportedAt = run.deps.clocks.nowMs();
  const { held } = page;
  const kept = page.rows.map((row) => (held === null ? null : heldRef(held, row)));
  const texts = page.rows.flatMap((row, i) =>
    kept[i] === null ? [exportLine(t.table, exportedAt, row.row)] : [],
  );
  const appended = await appendTexts(run, t, texts);
  page.tally.noteAppended(texts.length);
  let next = 0;
  const lines = page.rows.map((row, i): ExportLine => {
    const ref = kept[i] ?? appended[next++];
    if (ref === undefined) {
      throw new Stopped({ stopped: 'archive', detail: `${t.table}: a line has no ref` });
    }
    return { row: row.row, ref };
  });
  // A raw-only table's op writes nothing: a page whose every line is held queues none.
  if (texts.length === 0 && t.target === null) {
    return 'ok';
  }
  return importLines(run, t, { ...page, lines, exportedAt });
};

/** R8: the stored watermark above the snapshot's largest id. */
const isAhead = async (
  run: RunState,
  t: PlannedTable,
  watermarkId: number | null,
): Promise<boolean> => {
  if (t.mode !== 'append' || watermarkId === null) {
    return false;
  }
  const [first] = await run.deps.pg.select(
    `SELECT max("id") AS max_id FROM ${quoteIdent(t.table)}`,
  );
  const max = first?.['max_id'];
  return typeof max === 'number' || typeof max === 'string'
    ? watermarkId > Number(max)
    : watermarkId > 0;
};

const pages = async (
  run: RunState,
  t: PlannedTable,
  at: {
    readonly tally: TableTally;
    readonly after: readonly JsonValue[] | null;
    readonly held: HeldLines | null;
  },
): Promise<void> => {
  const next = createPager(run.deps.pg, t, run.deps.pageBytes ?? PAGE_BYTES);
  let after = at.after;
  for (;;) {
    if (run.deps.signal.aborted) {
      throw new Stopped({ stopped: 'aborted', detail: `${t.table}: aborted` });
    }
    const rows = await next(after);
    const last = rows.at(-1);
    if (last === undefined) {
      return;
    }
    at.tally.noteRead(rows.length);
    if ((await writePage(run, t, { rows, tally: at.tally, held: at.held })) === 'refused') {
      return;
    }
    await run.deps.yieldMacrotask();
    after = last.key;
  }
};

/** The table's rows past its watermark: a PoE1 stash history by its own pages, else the replay then the keyset pages. */
const readRows = async (
  run: RunState,
  t: PlannedTable,
  at: {
    readonly tally: TableTally;
    readonly watermarkId: number | null;
    readonly held: HeldLines | null;
  },
): Promise<void> => {
  if (t.target === 'stash_snapshots' && run.deps.poe1 !== undefined) {
    const done = await stashPages({
      ...run.deps,
      t,
      poe1: run.deps.poe1,
      noteRead: at.tally.noteRead.bind(at.tally),
      write: async (rows, stash) =>
        writePage(run, t, { rows, tally: at.tally, held: at.held, stash }),
    });
    if (!done.ok) {
      throw new Stopped(done.error);
    }
    return;
  }
  const replay = t.mode === 'append' ? await replayOf(run, t, at) : null;
  if (replay?.refused !== true) {
    await pages(run, t, {
      tally: at.tally,
      after: firstAfter(t, replay?.lastId ?? at.watermarkId),
      held: at.held,
    });
  }
};

/** D-S11-16: a full table's held lines, scanned once before its first page; an append table reads only past its watermark. */
const heldOf = async (run: RunState, t: PlannedTable): Promise<HeldLines | null> => {
  if (t.mode !== 'full') {
    return null;
  }
  const held = await heldLines(run.deps.store, t);
  if (!held.ok) {
    throw new Stopped({ stopped: 'archive', detail: `${t.table}: ${held.error}` });
  }
  return held.value;
};

const exportTable = async (run: RunState, t: PlannedTable): Promise<TableRun> => {
  const tally = new TableTally(t);
  if (t.state === 'absent') {
    return tally.run();
  }
  const stored = run.deps.store.watermark(t.table);
  if (!stored.ok) {
    throw new Stopped({ stopped: 'archive', detail: stored.error.detail });
  }
  tally.noteWatermark(stored.value);
  if (t.target === 'merchant_sales') {
    await readOwnKeys(run);
  }
  const watermarkId = t.mode === 'append' ? (stored.value?.id ?? null) : null;
  if (await isAhead(run, t, watermarkId)) {
    tally.noteAhead();
    return tally.run();
  }
  await readRows(run, t, { tally, watermarkId, held: await heldOf(run, t) });
  return tally.run();
};

/** R7: every map table in map order, my_listings before merchant_sales (R15). */
export const exportTables = async (deps: ExportDeps): Promise<ExportResult> => {
  const run = new RunState(deps);
  const tables: TableRun[] = [];
  const at = { table: '' };
  try {
    for (const t of deps.plan) {
      at.table = t.table;
      tables.push(await exportTable(run, t));
    }
  } catch (error) {
    if (error instanceof Stopped) {
      return run.result(tables, error.stop);
    }
    if (error instanceof PgRefused) {
      return run.result(tables, { stopped: 'pg', detail: error.message });
    }
    // R21: a disk refusal (ENOENT, ENOSPC, EPERM) did not run, exit 2 with its line.
    if (isIoError(error)) {
      return run.result(tables, { stopped: 'archive', detail: `${at.table}: ${error.message}` });
    }
    throw error;
  }
  return run.result(tables, null);
};
