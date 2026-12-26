// @layer module. S18 Task 13: the grading worker's names resolve from the store's duckdb subpath and the pricing barrel (covers no AC).
import { describe, expect, it } from 'vitest';
import * as pricing from '@exile-workbench/pricing';
import * as duckdb from '@exile-workbench/store/duckdb';

describe('grading barrels', () => {
  it('openDuckDb, compactArchive, streamLines, loadSnapshotRows and the candidate queries resolve from @exile-workbench/store/duckdb, and TruthRuleSchema, checkRule, parseOldCheck, the pair makers, buildReport and runStamp from @exile-workbench/pricing', () => {
    const store = [
      duckdb.openDuckDb,
      duckdb.compactArchive,
      duckdb.streamLines,
      duckdb.loadSnapshotRows,
      duckdb.gradedChecks,
      duckdb.windowCounts,
      duckdb.vanishCandidates,
      duckdb.createRepeats,
      duckdb.loadSearches,
      duckdb.repeatCandidates,
      duckdb.ledgerCandidates,
      duckdb.noteCandidates,
      duckdb.createOldChecks,
      duckdb.loadOldChecks,
      duckdb.oldReplays,
      duckdb.oldNoteCandidates,
      duckdb.harvestCandidates,
      duckdb.openReadConnection,
      duckdb.createNodeArchiveFs,
    ];
    expect(store.every((f) => typeof f === 'function')).toBe(true);
    expect(duckdb.CAP_BYTES).toBe(268_435_456);
    const grading = [
      pricing.checkRule,
      pricing.parseOldCheck,
      pricing.vanishPairs,
      pricing.repeatPairs,
      pricing.ledgerPairs,
      pricing.notePairs,
      pricing.oldNotePairs,
      pricing.harvestPairs,
      pricing.buildReport,
      pricing.runStamp,
      pricing.armOf,
    ];
    expect(grading.every((f) => typeof f === 'function')).toBe(true);
    expect(typeof pricing.TruthRuleSchema.safeParse).toBe('function');
    expect(typeof pricing.GradeReportSchema.safeParse).toBe('function');
  });
});
