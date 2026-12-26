// Listing ingest (S5 R8, R11, S9 R25, S12a R35): a fetch record's line becomes one op per deriver that yields rows, so
// live and rebuilt rows come from one derive and each table keeps its own op and its own store-rejected line.
import type { ArchiveRef, TradeArchiveRecord } from '../archive/types.ts';
import { deriveOp, type Deriver, type DerivedRow } from '../rebuild/deriver.ts';
import { myListingAsksDeriver } from '../shop-watch/derive.ts';
import type { SqlOp } from '../writer/ops.ts';
import { listingSnapshotsDeriver } from './deriver.ts';

/** The ops a record's resolved line gives, in deriver order, `[]` for none: the line is written either way (edges). */
export type IngestOp = (record: TradeArchiveRecord, ref: ArchiveRef) => readonly SqlOp[];

const LIVE_DERIVERS: readonly Deriver<DerivedRow>[] = [
  listingSnapshotsDeriver,
  myListingAsksDeriver,
] as const;

/** R11: rows from the resolved ref only (R8), by each deriver's rules (S9 R25). */
export const ingestOp: IngestOp = (record, ref) =>
  LIVE_DERIVERS.flatMap((deriver) => {
    const op = deriveOp(deriver, deriver.derive(record, ref), ref);
    return op === null ? [] : [op];
  });
