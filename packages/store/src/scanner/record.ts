// The scan run op (S29 R4): one SqlOp inside the writer's transaction, the scan_runs row first (its id is the vanishes'
// scan_run_id), then every vanished listing the query has no scan_vanishes row of. An incomplete run writes its row alone.
import { sql, type CompiledQuery } from 'kysely';
import type { SqlOp } from '../writer/ops.ts';
import { scannerDb } from './pick.ts';
import type { ScanRunResult, ScanRunWrite } from './types.ts';

const OP_OVERHEAD_BYTES = 64;

const runQuery = (run: ScanRunWrite): CompiledQuery =>
  scannerDb()
    .insertInto('scan_runs')
    .values({
      scanned_at_ms: run.scannedAtMs,
      league: run.league,
      query_id: run.queryId,
      asked: run.asked,
      alive: run.alive,
      complete: run.complete ? 1 : 0,
      error: run.complete ? null : run.error,
    })
    .compile();

/** R4: once per (league, listing_id, query_id): S30 pairs a row by its query, so one query's vanish never hides another's. */
const vanishesQuery = (
  run: ScanRunWrite,
  o: { readonly runId: number; readonly rowsJson: string },
): CompiledQuery =>
  scannerDb()
    .insertInto('scan_vanishes')
    .columns([
      'vanished_at_ms',
      'league',
      'listing_id',
      'query_id',
      'scan_run_id',
      'last_seen_at_ms',
      'ask_amount',
      'ask_currency',
    ])
    .expression(
      sql`SELECT ${run.scannedAtMs}, ${run.league}, j.value ->> '$.listingId', ${run.queryId}, ${o.runId}, j.value ->> '$.lastSeenAtMs', j.value ->> '$.askAmount', j.value ->> '$.askCurrency' FROM json_each(${o.rowsJson}) AS j WHERE NOT EXISTS (SELECT 1 FROM scan_vanishes AS v WHERE v.league = ${run.league} AND v.listing_id = j.value ->> '$.listingId' AND v.query_id = ${run.queryId})`,
    )
    .compile();

/** The op and, after it ran, its run id and how many vanishes it added. */
export const scanRunOp = (run: ScanRunWrite): SqlOp & { readonly result: () => ScanRunResult } => {
  const state = { runId: 0, vanished: 0 };
  const vanished = run.complete ? run.vanished : [];
  const rowsJson = JSON.stringify(vanished);
  return {
    kind: 'scan_runs',
    bytes: Buffer.byteLength(rowsJson, 'utf8') + OP_OVERHEAD_BYTES,
    row: {
      league: run.league,
      queryId: run.queryId,
      asked: run.asked,
      alive: run.alive,
      vanished: vanished.length,
    },
    run: (db) => {
      const inserted = runQuery(run);
      state.runId = Number(db.prepare(inserted.sql).run(...inserted.parameters).lastInsertRowid);
      const vanishes = vanishesQuery(run, { runId: state.runId, rowsJson });
      state.vanished = db.prepare(vanishes.sql).run(...vanishes.parameters).changes;
    },
    result: () => ({ runId: state.runId, vanished: state.vanished }),
  };
};
