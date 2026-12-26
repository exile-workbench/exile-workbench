// The archive line envelope (S11 R6, data): `{ v: 1, table, exportedAt, row }` in that order, `row` members in catalog order.
import type { JsonValue } from './encode.ts';

/** One `export-pg/<table>` line, without its line end. */
export const exportLine = (
  table: string,
  exportedAt: number,
  row: Readonly<Record<string, JsonValue>>,
): string => JSON.stringify({ v: 1, table, exportedAt, row });
