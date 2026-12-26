// The report line's tables (S11 R21): each verified table with what the export did to it, in verify order.
import type { JsonValue } from './map/encode.ts';
import type { ExportResult } from './run/export.ts';
import type { VerifyResult } from './verify/verify.ts';

type TableReport = Readonly<Record<string, JsonValue>>;

export const tablesOf = (
  exported: ExportResult | null,
  verified: VerifyResult,
): readonly TableReport[] =>
  verified.tables.map((v) => {
    const run = exported?.tables.find((t) => t.table === v.table);
    return {
      table: v.table,
      mode: run?.mode ?? null,
      state: v.state,
      read: run?.read ?? 0,
      appended: run?.appended ?? 0,
      inserted: run?.inserted ?? {},
      kept: run?.kept ?? {},
      skipped: run?.skipped ?? {},
      source: v.source,
      target: v.target,
      members: v.members,
      watermark: run?.watermark ?? null,
    };
  });
