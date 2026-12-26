// The exportPg facade (S11 R6, R17, R19): lines appended before their op, the op through the writer with its refused and retryable answers, and the verification reads, for the export-pg tool only.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { AppendResult } from '../archive/appender.ts';
import type { ArchiveFs } from '../archive/port.ts';
import type { ArchiveFailure, ArchiveReadError, ArchiveRef } from '../archive/types.ts';
import type { StoreClocks } from '../deps.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import { classifyError } from '../writer/classify.ts';
import type { WriteResult } from '../writer/writer.ts';
import type { SqlOp } from '../writer/ops.ts';
import { importPageOp, watermarkKey, type ImportPage } from './import-op.ts';
import {
  appliedMigrations,
  exportedChecks,
  listingFiles,
  presentKeys,
  stashSnapshotsAt,
  type KeyTable,
  type ListingFile,
} from './reads.ts';
import { scanStream, type ScanCount, type ScanOptions } from './scan.ts';
import type { ImportReport, JsonValue, OldRow } from './types.ts';

export type ImportAnswer =
  | { readonly kind: 'ok'; readonly report: ImportReport }
  | {
      readonly kind: 'refused';
      readonly table: string;
      readonly firstKey: string;
      readonly error: string;
    }
  | { readonly kind: 'retryable'; readonly error: StoreWriteError };

export type Watermark = { readonly id: number; readonly ts: JsonValue | null };

export type ExportPgStore = {
  /** R6: one line at a time to stream `export-pg/<table>`, stopping at the first failure. */
  readonly appendLines: (
    table: string,
    lines: readonly string[],
    signal: AbortSignal,
  ) => Promise<Result<readonly ArchiveRef[], ArchiveFailure>>;
  /** R21: the run's report line to stream `export-pg-runs`. */
  readonly appendRun: (line: string, signal: AbortSignal) => Promise<AppendResult>;
  /** R20 amended (D-S11-17): the stat of each image a run hashed to its name, to stream `export-pg-images`. */
  readonly appendImageChecks: (
    lines: readonly string[],
    signal: AbortSignal,
  ) => Promise<Result<readonly ArchiveRef[], ArchiveFailure>>;
  readonly importPage: (page: Omit<ImportPage, 'nowMs'>) => Promise<ImportAnswer>;
  readonly watermark: (table: string) => Result<Watermark | null, StoreReadError>;
  readonly appliedMigrations: () => ReturnType<typeof appliedMigrations>;
  readonly exportedChecks: () => ReturnType<typeof exportedChecks>;
  readonly presentKeys: (
    table: KeyTable,
    keys: readonly (readonly JsonValue[])[],
  ) => ReturnType<typeof presentKeys>;
  readonly listingFiles: () => Promise<Result<readonly ListingFile[], StoreReadError>>;
  /** S36 R11: what the store holds at one old snapshot's key. */
  readonly stashSnapshotsAt: (
    keys: Parameters<typeof stashSnapshotsAt>[1],
  ) => ReturnType<typeof stashSnapshotsAt>;
  readonly scanStream: (
    stream: string,
    onLine: ScanOptions['onLine'],
  ) => Promise<Result<ScanCount, ArchiveReadError>>;
  /** R7a: the text of the one line `ref` points at, so a replay holds one piece of lines at a time, never the stream. */
  readonly readLine: (ref: ArchiveRef) => Promise<Result<string, ArchiveReadError>>;
};

export type ExportPgDeps = {
  readonly append: (stream: string, line: string, signal: AbortSignal) => Promise<AppendResult>;
  /** The writer's durable submit: it settles on a retryable failure too, where `submit` keeps the batch queued (S5 R7, R20). */
  readonly submitDurable: (op: SqlOp) => Promise<WriteResult>;
  /** The archive reader's pointer read (S5 R10). */
  readonly read: (ref: ArchiveRef) => Promise<Result<string, ArchiveReadError>>;
  readonly readDb: Database.Database;
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
};

const WatermarkSchema = z.looseObject({
  v: z.literal(1),
  id: z.number(),
  ts: z.union([z.number(), z.string(), z.null()]),
});

/** The first line's key as the tool writes keys: its id, or league and listing_id for my_listings. */
const firstKeyOf = (row: OldRow | undefined): string => {
  if (row === undefined) {
    return '[]';
  }
  return 'id' in row
    ? JSON.stringify([row['id']])
    : JSON.stringify([row['league'] ?? null, row['listing_id'] ?? null]);
};

/** The writer answers a refused or retryable op as `<code>: <message>`, the code's class decides (S5 R7). */
const isRetryable = (detail: string): boolean => {
  const code = detail.slice(0, Math.max(0, detail.indexOf(':')));
  return classifyError(Object.assign(new Error(detail), { code })).class === 'retry' && code !== '';
};

const readFailure = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: error instanceof Error ? error.message : String(error) },
});

const readWatermark = (
  readDb: Database.Database,
  table: string,
): Result<Watermark | null, StoreReadError> => {
  let value: unknown;
  try {
    value = readDb.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(watermarkKey(table));
  } catch (error) {
    return readFailure(error);
  }
  if (typeof value !== 'string') {
    return { ok: true, value: null };
  }
  const parsed = parseJson(value, WatermarkSchema, 'export-pg watermark');
  return parsed.ok
    ? { ok: true, value: { id: parsed.value.id, ts: parsed.value.ts } }
    : { ok: false, error: { code: 'store.read', detail: `${watermarkKey(table)} unreadable` } };
};

const appendAll = async (
  deps: ExportPgDeps,
  {
    stream,
    lines,
    signal,
  }: { readonly stream: string; readonly lines: readonly string[]; readonly signal: AbortSignal },
): Promise<Result<readonly ArchiveRef[], ArchiveFailure>> => {
  const refs: ArchiveRef[] = [];
  for (const line of lines) {
    const appended = await deps.append(stream, line, signal);
    if (!appended.ok) {
      return appended;
    }
    refs.push(appended.value);
  }
  return { ok: true, value: refs };
};

/** R17: the op only after its lines' refs, the writer's answer split into refused and retryable. */
const importOne = async (
  deps: ExportPgDeps,
  page: Omit<ImportPage, 'nowMs'>,
): Promise<ImportAnswer> => {
  const op = importPageOp({ ...page, nowMs: deps.clocks.nowMs() });
  const result = await deps.submitDurable(op);
  if (result.ok) {
    return { kind: 'ok', report: op.report() };
  }
  if (result.error.code !== 'store.write' || isRetryable(result.error.detail)) {
    return { kind: 'retryable', error: result.error };
  }
  return {
    kind: 'refused',
    table: page.table,
    firstKey: firstKeyOf(page.lines[0]?.row),
    error: result.error.detail,
  };
};

/** The Store's exportPg member (Facade pattern), built from the writer, the appender, the read connection and the archive fs. */
export const createExportPgStore = (deps: ExportPgDeps): ExportPgStore => ({
  appendRun: async (line, signal) => deps.append('export-pg-runs', line, signal),
  appendImageChecks: async (lines, signal) =>
    appendAll(deps, { stream: 'export-pg-images', lines, signal }),
  appendLines: async (table, lines, signal) =>
    appendAll(deps, { stream: `export-pg/${table}`, lines, signal }),
  importPage: async (page) => importOne(deps, page),
  watermark: (table) => readWatermark(deps.readDb, table),
  appliedMigrations: () => appliedMigrations(deps.readDb),
  exportedChecks: () => exportedChecks(deps.readDb),
  presentKeys: (table, keys) => presentKeys(deps.readDb, table, keys),
  stashSnapshotsAt: (keys) => stashSnapshotsAt(deps.readDb, keys),
  listingFiles: async () =>
    listingFiles({
      readDb: deps.readDb,
      fs: deps.fs,
      clocks: deps.clocks,
      yieldMacrotask: deps.yieldMacrotask,
    }),
  readLine: async (ref) => deps.read(ref),
  scanStream: async (stream, onLine) =>
    scanStream({
      fs: deps.fs,
      stream,
      clocks: deps.clocks,
      yieldMacrotask: deps.yieldMacrotask,
      onLine,
    }),
});
