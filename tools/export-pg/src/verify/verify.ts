// The verification (S11 R18-R20, D-S11-X3): each map table's snapshot half against its export-pg stream, the SQLite targets against the snapshot's rows mapped by the store's own mappers, and every named image re-hashed.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseJson, type Game } from '@exile-workbench/contracts';
import {
  mapCheck,
  mapListing,
  mapSale,
  type ExportPgStore,
  type KeyTable,
  type OldRow,
} from '@exile-workbench/store';
import { checkImage, type ImageFs, type ImageStamp } from '../images/png.ts';
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import type { Pacer } from '../pace.ts';
import type { PgPort, PgRow } from '../pg/port.ts';
import { createPager } from '../pg/pager.ts';
import { PAGE_BYTES } from '../pg/sql.ts';
import type { ImageCheck, ImageChecks } from './image-checks.ts';
import { keyOf, keyText, statsOf, type KeyedRow, type TableStats } from './keys.ts';
import { stashSnapshotsVerdict } from './verify-stash.ts';

type Member = 'count' | 'minTime' | 'maxTime' | 'keysSha256';

type TableVerdict = {
  readonly table: string;
  readonly state: 'ok' | 'differs' | 'absent' | 'watermark-ahead';
  readonly source: TableStats;
  readonly target: TableStats;
  readonly members: readonly Member[];
};

type TargetVerdict = {
  readonly target: string;
  readonly state: 'ok' | 'differs';
  readonly detail: string;
};

export type VerifyResult = {
  readonly tables: readonly TableVerdict[];
  readonly targets: readonly TargetVerdict[];
  readonly images: {
    readonly checked: number;
    /** D-S11-17: images trusted by their recorded stat, and images read and hashed. */
    readonly trusted: number;
    readonly hashed: number;
    readonly failed: readonly string[];
    /** D-S11-17: each image hashed ok whose stat the record lacks, for the run to append. */
    readonly fresh: readonly ImageCheck[];
  };
};

export type VerifyDeps = {
  readonly pg: PgPort;
  readonly store: ExportPgStore;
  readonly plan: readonly PlannedTable[];
  readonly images: { readonly fs: ImageFs; readonly dir: string };
  readonly pacer: Pacer;
  readonly yieldMacrotask: () => Promise<void>;
  /** R19: the stamp keys the export added, none under `--verify-only`. */
  readonly addedStamps: readonly (readonly JsonValue[])[];
  /** S36 R5: the game whose run ids the asks got; every caller names it. */
  readonly game: Game;
  /** D-S11-17: the recorded image checks and `--deep`; absent, every image is read. */
  readonly imageChecks?: { readonly known: ImageChecks; readonly deep: boolean };
};

const MEMBERS = ['count', 'minTime', 'maxTime', 'keysSha256'] as const satisfies readonly Member[];

/** The rows mapped for R19, filled while the snapshot is read once. */
type Expected = {
  readonly game: Game;
  readonly runIds: string[];
  readonly listingKeys: (readonly JsonValue[])[];
  readonly saleKeys: (readonly JsonValue[])[];
  /** S36 R11: every old stash tab's (league, id). */
  readonly tabKeys: (readonly JsonValue[])[];
};

const NO_REF = { file: '', offset: 0, length: 0 } as const;

/** What one old row of a target adds to the expected keys. */
type Noter = (expected: Expected, row: OldRow) => void;

const noteNothing: Noter = () => undefined;

const noteCheck: Noter = (expected, row) => {
  const mapped = mapCheck(row, expected.game);
  if (mapped.kind === 'row') {
    expected.runIds.push(mapped.row.run_id);
  }
};

const noteListing: Noter = (expected, row) => {
  const mapped = mapListing(row);
  if (mapped.kind === 'row') {
    expected.listingKeys.push([mapped.row.league, mapped.row.listing_id]);
  }
};

const noteSale: Noter = (expected, row) => {
  const mapped = mapSale({ row, ref: NO_REF });
  if (mapped.kind === 'row') {
    expected.saleKeys.push([mapped.row.league, mapped.row.listing_id, mapped.row.sold_at]);
  }
};

const noteTab: Noter = (expected, row) => {
  expected.tabKeys.push([row['league'] ?? null, row['id'] ?? null]);
};

/** One handler per target, every target named: a new target does not compile until it has one. */
const NOTERS = {
  price_checks: noteCheck,
  my_listings: noteListing,
  merchant_sales: noteSale,
  stash_tabs: noteTab,
  listing_snapshots: noteNothing,
  stash_snapshots: noteNothing,
} as const satisfies Record<NonNullable<PlannedTable['target']>, Noter>;
const noteExpected = (expected: Expected, t: PlannedTable, row: OldRow): void => {
  if (t.target !== null) {
    NOTERS[t.target](expected, row);
  }
};

/** A table whose rows R19 maps or whose images R20 checks is paged whole, any other read by its keys only. */
const needsRows = (t: PlannedTable): boolean =>
  t.png !== null ||
  t.target === 'price_checks' ||
  t.target === 'my_listings' ||
  t.target === 'merchant_sales' ||
  t.target === 'stash_tabs';

const sourceHalf = async (
  deps: VerifyDeps,
  t: PlannedTable,
  sink: { readonly expected: Expected; readonly images: Set<string> },
): Promise<readonly KeyedRow[]> => {
  const rows: KeyedRow[] = [];
  if (!needsRows(t)) {
    for await (const { key, time } of deps.pg.keys(t)) {
      rows.push({ key, time, exportedAt: 0, order: rows.length });
    }
    return rows;
  }
  // The export's pages: at most PAGE_ROWS rows and PAGE_BYTES of row text each.
  const next = createPager(deps.pg, t, PAGE_BYTES);
  let after: readonly JsonValue[] | null = null;
  for (;;) {
    const page: readonly PgRow[] = await next(after);
    const last = page.at(-1);
    if (last === undefined) {
      return rows;
    }
    for (const row of page) {
      rows.push({ key: row.key, time: row.time, exportedAt: 0, order: rows.length });
      noteExpected(sink.expected, t, row.row);
      if (row.png !== null) {
        sink.images.add(row.png.sha256);
      }
    }
    await deps.yieldMacrotask();
    after = last.key;
  }
};

// R6's envelope, loose so a later member passes.
const EnvelopeSchema = z.looseObject({
  exportedAt: z.number(),
  row: z.record(z.string(), z.json()),
});

const targetHalf = async (deps: VerifyDeps, t: PlannedTable): Promise<readonly KeyedRow[]> => {
  const rows: KeyedRow[] = [];
  const scanned = await deps.store.scanStream(`export-pg/${t.table}`, (line) => {
    const parsed = parseJson(line.text, EnvelopeSchema, 'export-pg line');
    if (parsed.ok) {
      const { row, exportedAt } = parsed.value;
      rows.push({
        key: keyOf(t.key, row),
        time: t.time === null ? null : (row[t.time] ?? null),
        exportedAt,
        order: rows.length,
      });
    }
  });
  if (!scanned.ok) {
    throw new Error(`export-pg/${t.table}: ${scanned.error.detail}`);
  }
  return rows;
};

/** R8: the stored watermark above the snapshot's largest id. */
const watermarkAhead = (
  deps: VerifyDeps,
  t: PlannedTable,
  source: readonly KeyedRow[],
): boolean => {
  if (t.mode !== 'append') {
    return false;
  }
  const held = deps.store.watermark(t.table);
  if (!held.ok || held.value === null) {
    return false;
  }
  const maxId = source.reduce((max, row) => Math.max(max, Number(row.key[0] ?? 0)), 0);
  return held.value.id > maxId;
};

const tableVerdict = async (
  deps: VerifyDeps,
  t: PlannedTable,
  sink: { readonly expected: Expected; readonly images: Set<string> },
): Promise<TableVerdict> => {
  if (t.state === 'absent') {
    // R22: an absent table is recorded, never read.
    const empty = statsOf([]);
    return { table: t.table, state: 'absent', source: empty, target: empty, members: [] };
  }
  const sourceRows = await sourceHalf(deps, t, sink);
  const source = statsOf(sourceRows);
  const target = statsOf(await targetHalf(deps, t));
  const members = MEMBERS.filter((m) => JSON.stringify(source[m]) !== JSON.stringify(target[m]));
  if (watermarkAhead(deps, t, sourceRows)) {
    return { table: t.table, state: 'watermark-ahead', source, target, members };
  }
  return {
    table: t.table,
    state: members.length === 0 ? 'ok' : 'differs',
    source,
    target,
    members,
  };
};

const bytesCompare = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

const runIdsSha256 = (ids: readonly string[]): string =>
  createHash('sha256').update(ids.toSorted(bytesCompare).join('\n'), 'utf8').digest('hex');

const checksVerdict = (deps: VerifyDeps, runIds: readonly string[]): TargetVerdict => {
  const held = deps.store.exportedChecks();
  if (!held.ok) {
    return { target: 'price_checks', state: 'differs', detail: held.error.detail };
  }
  const want = { count: runIds.length, runIdsSha256: runIdsSha256(runIds) };
  const same = held.value.count === want.count && held.value.runIdsSha256 === want.runIdsSha256;
  return {
    target: 'price_checks',
    state: same ? 'ok' : 'differs',
    detail: `count ${String(held.value.count)} of ${String(want.count)}`,
  };
};

const keysVerdict = (
  deps: VerifyDeps,
  table: KeyTable,
  keys: readonly (readonly JsonValue[])[],
): TargetVerdict => {
  const held = deps.store.presentKeys(table, keys);
  if (!held.ok) {
    return { target: table, state: 'differs', detail: held.error.detail };
  }
  const missing = keys.map(keyText).filter((text) => !held.value.has(text));
  return {
    target: table,
    state: missing.length === 0 ? 'ok' : 'differs',
    detail:
      missing.length === 0 ? `${String(keys.length)} present` : `missing ${missing.join(', ')}`,
  };
};

const listingsVerdict = async (deps: VerifyDeps): Promise<TargetVerdict> => {
  const files = await deps.store.listingFiles();
  if (!files.ok) {
    return { target: 'listing_snapshots', state: 'differs', detail: files.error.detail };
  }
  const bad = files.value.filter((file) => file.state === 'differs' || file.state === 'no-source');
  return {
    target: 'listing_snapshots',
    state: bad.length === 0 ? 'ok' : 'differs',
    detail:
      bad.length === 0
        ? `${String(files.value.length)} files`
        : bad.map((f) => `${f.file} ${String(f.found)} of ${String(f.expected)}`).join(', '),
  };
};

/** R20 amended (D-S11-17): a recorded and unchanged image is trusted unless `deep`; `fresh` holds each ok stat the record lacks. */
const imagesVerdict = async (
  deps: VerifyDeps,
  hashes: ReadonlySet<string>,
): Promise<VerifyResult['images']> => {
  const failed: string[] = [];
  const fresh: ImageCheck[] = [];
  const counts = { trusted: 0, hashed: 0 };
  const known = deps.imageChecks?.known ?? new Map<string, ImageStamp>();
  for (const sha256 of [...hashes].toSorted(bytesCompare)) {
    const recorded = known.get(sha256) ?? null;
    const { state, stamp, hashed } = await checkImage({
      fs: deps.images.fs,
      dir: deps.images.dir,
      sha256,
      pacer: deps.pacer,
      known: deps.imageChecks?.deep === true ? null : recorded,
    });
    counts.hashed += Number(hashed);
    counts.trusted += Number(state === 'ok' && !hashed);
    if (state !== 'ok') {
      failed.push(`${sha256}: ${state}`);
    } else if (
      stamp !== null &&
      (recorded?.size !== stamp.size || recorded.mtimeMs !== stamp.mtimeMs)
    ) {
      fresh.push({ sha256, stamp });
    }
  }
  return { checked: hashes.size, ...counts, failed, fresh };
};

/** R18-R20 over one read-only snapshot: the caller holds the transaction open around the call. */
export const verifyAll = async (deps: VerifyDeps): Promise<VerifyResult> => {
  const expected: Expected = {
    game: deps.game,
    runIds: [],
    listingKeys: [],
    saleKeys: [],
    tabKeys: [],
  };
  const sink = { expected, images: new Set<string>() };
  const tables: TableVerdict[] = [];
  for (const t of deps.plan) {
    tables.push(await tableVerdict(deps, t, sink));
  }
  const planned = new Set(deps.plan.filter((t) => t.state === 'present').map((t) => t.target));
  const targets: TargetVerdict[] = [];
  if (planned.has('price_checks')) {
    targets.push(checksVerdict(deps, sink.expected.runIds));
  }
  if (planned.has('listing_snapshots')) {
    targets.push(await listingsVerdict(deps));
  }
  if (planned.has('my_listings')) {
    targets.push(keysVerdict(deps, 'my_listings', sink.expected.listingKeys));
  }
  if (planned.has('merchant_sales')) {
    targets.push(keysVerdict(deps, 'merchant_sales', sink.expected.saleKeys));
    targets.push(keysVerdict(deps, 'sold_stamps', deps.addedStamps));
  }
  if (planned.has('stash_tabs')) {
    targets.push(keysVerdict(deps, 'stash_tabs', sink.expected.tabKeys));
  }
  if (planned.has('stash_snapshots')) {
    targets.push(await stashSnapshotsVerdict(deps));
  }
  return { tables, targets, images: await imagesVerdict(deps, sink.images) };
};

/** R21: exit 0 when every table, target and image is ok, else 1. */
export const verdictOf = (result: VerifyResult): 0 | 1 =>
  result.tables.every((t) => t.state === 'ok' || t.state === 'absent') &&
  result.targets.every((t) => t.state === 'ok') &&
  result.images.failed.length === 0
    ? 0
    : 1;
