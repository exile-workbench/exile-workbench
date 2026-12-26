// @layer unit. S9 Task 22: the M2 names resolve from the package entry, imported by package name as the daemon tasks and S19 import them.
import { describe, expect, it } from 'vitest';
import {
  checkIntegrity,
  DERIVERS,
  MUTABLE_TABLES,
  openReadOnly,
  snapshotStateFile,
  verifyFromArchive,
} from '@exile-workbench/store';
import type * as StoreEntry from '@exile-workbench/store';
import type {
  DerivedRow,
  Deriver,
  HeavyReadError,
  IntegrityError,
  MutableTable,
  ReadOnlyStore,
  Reads,
  RepairReport,
  SnapshotError,
  SnapshotOptions,
  VerifyReport,
} from '@exile-workbench/store';

describe('store exports m2', () => {
  it('openReadOnly, verifyFromArchive, snapshotStateFile, checkIntegrity, MUTABLE_TABLES, DERIVERS and the types Reads, ReadOnlyStore, HeavyReadError, VerifyReport, RepairReport, MutableTable, Deriver and DerivedRow resolve from the package entry', () => {
    expect(typeof openReadOnly).toBe('function');
    expect(typeof verifyFromArchive).toBe('function');
    expect(typeof snapshotStateFile).toBe('function');
    expect(typeof checkIntegrity).toBe('function');
    expect(Array.isArray(MUTABLE_TABLES)).toBe(true);
    expect(Array.isArray(DERIVERS)).toBe(true);

    const busy: HeavyReadError = { code: 'store.read_busy', detail: 'one read at a time' };
    const reads: Reads = { run: async () => Promise.resolve({ ok: false, error: busy }) };
    const store: ReadOnlyStore = { reads, close: () => undefined };
    const row: DerivedRow = { id: 1, label: 'a', gone: null };
    const deriver: Deriver<DerivedRow> = {
      table: 't',
      streams: ['s'],
      lineIndexColumn: 'i',
      lookup: ['id'],
      derive: () => [row],
    };
    const verify: VerifyReport = { exit: 0, files: [], reason: null };
    const repair: RepairReport = { files: [], refused: [], incomplete: null };
    const table: MutableTable = { table: 't', set: [], delete: false, why: 'test' };
    const snapshotError: SnapshotError = { kind: 'snapshot', cause: 'aborted', detail: 'x' };
    const snapshotOptions: SnapshotOptions = {
      source: 'a.db',
      dest: 'b.db',
      signal: new AbortController().signal,
    };
    const integrity: IntegrityError = { kind: 'integrity', lines: [] };

    expect(store.reads).toBe(reads);
    expect(deriver.derive(null, { file: 'f', offset: 0, length: 1 })).toEqual([row]);
    expect([verify.exit, repair.incomplete, table.delete]).toEqual([0, null, false]);
    expect([snapshotError.cause, snapshotOptions.dest, integrity.lines]).toEqual([
      'aborted',
      'b.db',
      [],
    ]);
  });

  it('the test seams stay off the package entry: HeavyRead is no export and openReadOnly takes no registry option (R35, tsc checks both)', () => {
    // @ts-expect-error R35: HeavyRead is a store-internal type, not on the package entry.
    const takesRead = (read: StoreEntry.HeavyRead<unknown, unknown>): boolean => read === null;
    // @ts-expect-error R35: the registry seam is no option of the public openReadOnly.
    const registry: Parameters<typeof openReadOnly>[0]['registry'] = undefined;

    expect([typeof takesRead, registry]).toEqual(['function', undefined]);
  });
});
