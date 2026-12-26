// Test kit of step 4 (S18 Task 15): a PoE2 run of gradeStep over a temp data folder, a migrated state file and archive streams, through real DuckDB. Test code only.
// eslint-disable-next-line no-restricted-imports -- the step reads a temp data folder the kit builds (S18 constraints)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TruthRule } from '@exile-workbench/pricing';
import { createNodeArchiveFs, openDuckDb, openReadConnection } from '@exile-workbench/store/duckdb';
import { seedState, writeArchive, type Row } from '../../../../test/grading-seed.ts';
import { gradeStep } from './grade-step.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => Date.UTC(2026, 9, 5),
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: (fn: () => void) => {
    fn();
    return () => undefined;
  },
} as const;

type Run = Awaited<ReturnType<typeof gradeStep>>;

/** `streams`: the lines of each archive stream, one day file each. */
export const graded = async (
  rule: TruthRule,
  rows: Readonly<Record<string, readonly Row[]>>,
  streams: Readonly<Record<string, readonly string[]>> = {},
): Promise<Run> => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-grade-step-'));
  try {
    const path = seedState(dataDir, rows);
    for (const [stream, lines] of Object.entries(streams)) {
      writeArchive(dataDir, `${stream}/2026-10-01.jsonl`, lines);
    }
    const conn = openReadConnection(path, clocks, silent);
    const db = await openDuckDb({ tempDir: join(dataDir, 'duck') });
    if (!conn.ok || !db.ok) {
      throw new Error('open failed');
    }
    try {
      const archiveRoot = join(dataDir, 'archive', 'poe2');
      return await gradeStep({
        game: 'poe2',
        db: db.value,
        conn: conn.value,
        league: 'Dawn',
        rule,
        archiveRoot,
        fs: createNodeArchiveFs(archiveRoot),
        clocks,
        yieldMacrotask: async () => Promise.resolve(),
      });
    } finally {
      db.value.close();
      conn.value.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
};

/** The truth pairs of one source over every arm. */
export const source = (run: Run, name: string) => {
  const all = run.sources.flatMap((s) => ('pairs' in s && s.source === name ? [s] : []));
  return {
    arm: all[0]?.arm ?? '',
    source: name,
    pairs: all.flatMap((s) => s.pairs),
    counts: all.reduce<Record<string, number>>((acc, s) => ({ ...acc, ...s.counts }), {}),
  };
};
