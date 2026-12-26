// @exile-workbench/store/duckdb: the grading child's one door to DuckDB, Parquet and the snapshot copy (S18 R28). Only apps/daemon/src/modules/grading/worker imports it.
export { createNodeArchiveFs } from '../archive/node-fs.ts';
export { CAP_BYTES, compactArchive } from '../parquet/compact.ts';
export { streamLines } from '../parquet/lines.ts';
export type { StreamLine } from '../parquet/lines.ts';
export type { ArchiveFs } from '../archive/port.ts';
export { openReadConnection } from '../read-conn.ts';
export type { ReadConnection } from '../read-conn.ts';
export type { OldCheckLine } from './old-checks.ts';
export type { GradingDb } from './open.ts';
export {
  createOldChecks,
  harvestCandidates,
  loadOldChecks,
  oldNoteCandidates,
  oldReplays,
} from './old-checks.ts';
export { openDuckDb } from './open.ts';
export {
  gradedChecks,
  ledgerCandidates,
  noteCandidates,
  scanVanishCandidates,
  vanishCandidates,
  windowCounts,
} from './pairs.ts';
export { createRepeats, loadSearches, repeatCandidates } from './repeats.ts';
export type { ArchivedSearch } from './repeats.ts';
export { loadSnapshotRows } from './snapshot-rows.ts';
