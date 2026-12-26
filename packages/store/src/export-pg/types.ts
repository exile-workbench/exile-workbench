// The export-pg shapes (S11 R5, R11-R17): an old row as R5 encoded it, a line with its archive ref, a mapper's answer and the import report.
import type { ArchiveRef } from '../archive/types.ts';
import type { DerivedRow } from '../rebuild/deriver.ts';

/** A JSON value as R5 encodes an old column. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** One old row, members by old column name. */
export type OldRow = Readonly<Record<string, JsonValue>>;

/** One `export-pg/<table>` line's row and where it landed. */
export type ExportLine = { readonly row: OldRow; readonly ref: ArchiveRef };

/** A mapper's answer: a row (with R12's strip flag, false for every table but price_checks) or a fixed skip reason. */
export type Mapped<R extends DerivedRow> =
  | { readonly kind: 'row'; readonly row: R; readonly rungsStripped: boolean }
  | { readonly kind: 'skip'; readonly reason: string };

/** What one import op did, per target table. */
export type ImportReport = {
  readonly table: string;
  readonly inserted: Readonly<Record<string, number>>;
  readonly kept: Readonly<Record<string, number>>;
  readonly skipped: Readonly<Record<string, number>>;
  readonly rungsStripped: number;
  /** R19: `[league, listing_id, sold_at]` of every stamp the op added. */
  readonly stamps: readonly (readonly JsonValue[])[];
};

/** A required number column, null when absent or not a number. */
export const numberOf = (row: OldRow, column: string): number | null => {
  const value = row[column];
  return typeof value === 'number' ? value : null;
};

/** A text column, null when absent or not a string. */
export const textOf = (row: OldRow, column: string): string | null => {
  const value = row[column];
  return typeof value === 'string' ? value : null;
};
