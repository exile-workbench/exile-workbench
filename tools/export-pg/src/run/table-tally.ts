// One table's counts of the export loop (S11 R21): rows read, lines appended, the import reports summed, the watermark and R8's ahead flag, as the report line names them.
import type { ImportReport, Watermark } from '@exile-workbench/store';
import type { PlannedTable } from '../map/catalog.ts';

type Counts = Readonly<Record<string, number>>;

export type TableRun = {
  readonly table: string;
  readonly mode: PlannedTable['mode'];
  readonly read: number;
  readonly appended: number;
  readonly inserted: Counts;
  readonly kept: Counts;
  readonly skipped: Counts;
  readonly rungsStripped: number;
  readonly watermark: Watermark | null;
  /** R8: the stored watermark is above the snapshot's largest id. */
  readonly watermarkAhead: boolean;
};

const merge = (into: Map<string, number>, from: Counts): void => {
  for (const [key, n] of Object.entries(from)) {
    into.set(key, (into.get(key) ?? 0) + n);
  }
};

/** One table's counts, report by report. */
export class TableTally {
  private readonly t: PlannedTable;
  private read = 0;
  private appended = 0;
  private rungsStripped = 0;
  private watermark: Watermark | null = null;
  private ahead = false;
  private readonly inserted = new Map<string, number>();
  private readonly kept = new Map<string, number>();
  private readonly skipped = new Map<string, number>();

  public constructor(t: PlannedTable) {
    this.t = t;
  }

  public noteRead(rows: number): void {
    this.read += rows;
  }

  public noteAppended(lines: number): void {
    this.appended += lines;
  }

  public noteWatermark(watermark: Watermark | null): void {
    this.watermark = watermark ?? this.watermark;
  }

  public noteAhead(): void {
    this.ahead = true;
  }

  public add(report: ImportReport): void {
    merge(this.inserted, report.inserted);
    merge(this.kept, report.kept);
    merge(this.skipped, report.skipped);
    this.rungsStripped += report.rungsStripped;
  }

  public run(): TableRun {
    return {
      table: this.t.table,
      mode: this.t.mode,
      read: this.read,
      appended: this.appended,
      inserted: Object.fromEntries(this.inserted),
      kept: Object.fromEntries(this.kept),
      skipped: Object.fromEntries(this.skipped),
      rungsStripped: this.rungsStripped,
      watermark: this.watermark,
      watermarkAhead: this.ahead,
    };
  }
}
