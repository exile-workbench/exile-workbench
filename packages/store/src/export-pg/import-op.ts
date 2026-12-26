// The export-pg import op (S11 R8, R14-R17): one page's rows into its target table and the table's watermark, in one writer transaction, no await.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { metaUpsert } from '../meta/meta.ts';
import { deriveOp, quoted, type DerivedRow } from '../rebuild/deriver.ts';
import { listingSnapshotsDeriver } from '../trade/deriver.ts';
import type { SqlOp } from '../writer/ops.ts';
import { mapCheck } from './map-checks.ts';
import { mapListing } from './map-listings.ts';
import { mapSale, stampOf } from './map-sales.ts';
import { importSnapshots, importTab, type StashPage } from './import-stash.ts';
import type { ExportLine, ImportReport, JsonValue, Mapped } from './types.ts';

export type ImportTarget =
  | 'price_checks'
  | 'listing_snapshots'
  | 'my_listings'
  | 'merchant_sales'
  | 'stash_tabs'
  | 'stash_snapshots';

export type ImportPage = {
  readonly table: string;
  readonly target: ImportTarget | null;
  readonly lines: readonly ExportLine[];
  /** `JSON.stringify([league, listing_id])` of every own listing (R15). */
  readonly ownKeys: ReadonlySet<string>;
  readonly watermark: { readonly id: number; readonly ts: JsonValue | null } | null;
  readonly exportedAt: number;
  readonly nowMs: number;
  /** S36 R5: the game whose run ids the asks get; every caller names it. */
  readonly game: Game;
  /** S36 R8: a stash_snapshots page's item rows, the run's expired -<old id> set and its one wall-clock reading. */
  readonly stash?: StashPage;
};

export type ImportOp = SqlOp & { readonly report: () => ImportReport };

const OP_OVERHEAD_BYTES = 64;
const WatermarkSchema = z.looseObject({ v: z.literal(1), id: z.number() });

/** The meta key of one old table's watermark. */
export const watermarkKey = (table: string): string => `export_pg:${table}`;

type Count = 'inserted' | 'kept' | 'skipped';

/** One op run's counts, per target table or skip reason. */
class Tally {
  private readonly counts = new Map<Count, Map<string, number>>([
    ['inserted', new Map()],
    ['kept', new Map()],
    ['skipped', new Map()],
  ]);

  private stripped = 0;

  private readonly stamps: (readonly JsonValue[])[] = [];

  public add(count: Count, key: string, n = 1): void {
    const of = this.counts.get(count);
    of?.set(key, (of.get(key) ?? 0) + n);
  }

  /** R12: counts a row whose answer lost its rungs. */
  public noteRow(row: { readonly rungsStripped: boolean }): void {
    this.stripped += Number(row.rungsStripped);
  }

  /** R19: the key of a stamp this op added. */
  public noteStamp(key: readonly JsonValue[]): void {
    this.stamps.push(key);
  }

  public report(table: string): ImportReport {
    const record = (count: Count): Readonly<Record<string, number>> =>
      Object.fromEntries(this.counts.get(count) ?? []);
    return {
      table,
      inserted: record('inserted'),
      kept: record('kept'),
      skipped: record('skipped'),
      rungsStripped: this.stripped,
      stamps: this.stamps,
    };
  }
}

type Run = { readonly db: Database.Database; readonly page: ImportPage; readonly tally: Tally };

const insertSql = (table: string, row: DerivedRow): string => {
  const columns = Object.keys(row);
  const names = columns.map((column) => quoted(column)).join(', ');
  const marks = columns.map(() => '?').join(', ');
  return `INSERT INTO ${quoted(table)} (${names}) VALUES (${marks}) ON CONFLICT DO NOTHING`;
};

/** R17: one row by its key, `true` when it was new. */
const insertByKey = (db: Database.Database, table: string, row: DerivedRow): boolean =>
  db.prepare(insertSql(table, row)).run(...Object.values(row)).changes === 1;

const RUN_ID_SQL = 'SELECT 1 FROM price_checks WHERE run_id = ? LIMIT 1';

const record = <R extends DerivedRow>(
  tally: Tally,
  mapped: Mapped<R>,
  write: (row: R) => void,
): void => {
  if (mapped.kind === 'skip') {
    tally.add('skipped', mapped.reason);
    return;
  }
  tally.noteRow(mapped);
  write(mapped.row);
};

const importCheck = (run: Run, line: ExportLine): void => {
  const { db, tally } = run;
  record(tally, mapCheck(line.row, run.page.game), (row) => {
    if (db.prepare(RUN_ID_SQL).get(row.run_id) !== undefined) {
      tally.add('kept', 'price_checks');
      return;
    }
    db.prepare(insertSql('price_checks', row)).run(...Object.values(row));
    tally.add('inserted', 'price_checks');
  });
};

const importListingSnapshot = ({ db, tally }: Run, line: ExportLine): void => {
  const value = { v: 1, table: 'listing_snapshots', row: line.row };
  const rows = listingSnapshotsDeriver.derive(value, line.ref);
  const op = deriveOp(listingSnapshotsDeriver, rows, line.ref);
  if (op === null) {
    tally.add('skipped', 'no-entry');
    return;
  }
  op.run(db);
  tally.add('inserted', 'listing_snapshots', op.inserted());
  tally.add('kept', 'listing_snapshots', rows.length - op.inserted());
};

const importListing = ({ db, tally }: Run, line: ExportLine): void => {
  record(tally, mapListing(line.row), (row) => {
    tally.add(insertByKey(db, 'my_listings', row) ? 'inserted' : 'kept', 'my_listings');
  });
};

/** R15: a stamp only for a sale this op inserted whose listing is an own one. */
const importSale = ({ db, page, tally }: Run, line: ExportLine): void => {
  record(tally, mapSale(line), (sale) => {
    if (!insertByKey(db, 'merchant_sales', sale)) {
      tally.add('kept', 'merchant_sales');
      return;
    }
    tally.add('inserted', 'merchant_sales');
    if (page.ownKeys.has(JSON.stringify([sale.league, sale.listing_id]))) {
      const stamp = stampOf(sale, page.exportedAt);
      const added = insertByKey(db, 'sold_stamps', stamp);
      tally.add(added ? 'inserted' : 'kept', 'sold_stamps');
      if (added) {
        tally.noteStamp([stamp.league, stamp.listing_id, stamp.sold_at]);
      }
    }
  });
};

const importLine = (run: Run, line: ExportLine): void => {
  switch (run.page.target) {
    case 'price_checks':
      importCheck(run, line);
      return;
    case 'listing_snapshots':
      importListingSnapshot(run, line);
      return;
    case 'my_listings':
      importListing(run, line);
      return;
    case 'merchant_sales':
      importSale(run, line);
      return;
    case 'stash_tabs':
      importTab(run, line);
      return;
    case 'stash_snapshots':
    case null:
      return;
  }
};

const storedWatermark = (db: Database.Database, key: string): number | null => {
  const value: unknown = db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key);
  if (typeof value !== 'string') {
    return null;
  }
  const parsed = parseJson(value, WatermarkSchema, 'export-pg watermark');
  if (!parsed.ok) {
    throw new Error(`export-pg import: ${key} holds an unreadable watermark`);
  }
  return parsed.value.id;
};

/** R8: the watermark never goes backward. A lower id throws, so the whole transaction rolls back. */
const writeWatermark = (db: Database.Database, page: ImportPage): void => {
  if (page.watermark === null) {
    return;
  }
  const key = watermarkKey(page.table);
  const stored = storedWatermark(db, key);
  if (stored !== null && page.watermark.id < stored) {
    throw new Error(
      `export-pg import: ${key} would move back from ${String(stored)} to ${String(page.watermark.id)}`,
    );
  }
  const value = JSON.stringify({
    v: 1,
    id: page.watermark.id,
    ts: page.watermark.ts,
    runAt: page.exportedAt,
  });
  metaUpsert(db, { key, value }, page.nowMs);
};

/** R17: every row of the page, then the watermark, inside the writer's one transaction. */
export const importPageOp = (page: ImportPage): ImportOp => {
  const state = { tally: new Tally() };
  return {
    kind: 'export_pg',
    // Summed from the refs: serializing the page builds one string of all its rows (a 1.8 GB page overran V8's string limit).
    bytes: page.lines.reduce((n, line) => n + line.ref.length + 1, OP_OVERHEAD_BYTES),
    // The rows are rebuildable from the lines: a rejected op names its table and its first and last line.
    row: {
      table: page.table,
      lines: page.lines.length,
      first: page.lines[0]?.ref ?? null,
      last: page.lines.at(-1)?.ref ?? null,
    },
    run: (db) => {
      const tally = new Tally();
      if (page.target === 'stash_snapshots') {
        importSnapshots({ db, page, tally });
      } else {
        for (const line of page.lines) {
          importLine({ db, page, tally }, line);
        }
      }
      writeWatermark(db, page);
      state.tally = tally;
    },
    report: () => state.tally.report(page.table),
  };
};
