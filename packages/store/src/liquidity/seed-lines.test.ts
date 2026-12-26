// @layer unit. S13 R17, AC19: the seed read from the export-pg archive streams.
import { describe, expect, it } from 'vitest';
import { FakeMonoClock } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { readSeed, SEED_ROWS_STREAM, SEED_SAMPLES_STREAM } from './seed-lines.ts';

const yieldMacrotask = async (): Promise<void> => {
  await Promise.resolve();
};

const line = (table: string, row: Record<string, unknown>): string =>
  `${JSON.stringify({ v: 1, table, row })}\n`;
const rowLine = (statId: string, ewma: number | null, updatedAt: number | null): string =>
  line('mod_liquidity', {
    league: 'L',
    category: 'Ring',
    stat_id: statId,
    drop_ratio_ewma: ewma,
    samples: 4,
    updated_at: updatedAt,
  });
const sampleLine = (id: number, ratio: number, flags: { readonly accepted: boolean }): string =>
  line('liquidity_samples', {
    id,
    ts: 1000 + id,
    league: 'L',
    category: 'Ring',
    stat_id: 'a',
    ratio,
    total_before: 1,
    total_after: 3,
    accepted: flags.accepted,
  });

const write = async (archive: MemoryArchive, file: string, text: string): Promise<void> => {
  await archive.append(file, new TextEncoder().encode(text));
};

describe('seed lines', () => {
  it('3 mod_liquidity lines with one key twice keep the newer updated_at, 6 sample lines keep old id order, a line that is not JSON and a row with drop_ratio_ewma null are skipped and counted, and absent streams answer an empty seed with 0 bad lines', async () => {
    const empty = await readSeed({ fs: new MemoryArchive(new FakeMonoClock()), yieldMacrotask });
    expect(empty).toEqual({ ok: true, value: { rows: [], samples: [], badLines: 0, nullRows: 0 } });

    const archive = new MemoryArchive(new FakeMonoClock());
    await write(
      archive,
      `${SEED_ROWS_STREAM}/2026-10-01.jsonl`,
      rowLine('a', 2, 200) + 'not json\n' + rowLine('b', null, 100),
    );
    await write(
      archive,
      `${SEED_ROWS_STREAM}/2026-10-02.jsonl`,
      rowLine('a', 3, 100) + rowLine('c', 5, null),
    );
    await write(
      archive,
      `${SEED_SAMPLES_STREAM}/2026-10-01.jsonl`,
      [
        sampleLine(4, 2, { accepted: true }),
        sampleLine(1, 2, { accepted: true }),
        sampleLine(6, 9, { accepted: false }),
        sampleLine(2, 2, { accepted: true }),
        sampleLine(5, 2, { accepted: true }),
        sampleLine(3, 2, { accepted: true }),
      ].join(''),
    );

    const seed = await readSeed({ fs: archive, yieldMacrotask });
    if (!seed.ok) {
      throw new Error(seed.error.detail);
    }
    expect(seed.value.rows).toEqual([
      { league: 'L', category: 'Ring', statId: 'a', ewma: 2, samples: 4, updatedAt: 200 },
      { league: 'L', category: 'Ring', statId: 'c', ewma: 5, samples: 4, updatedAt: null },
    ]);
    expect(seed.value.samples.map((s) => [s.id, s.accepted])).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 0],
    ]);
    expect(seed.value.samples[0]).toEqual({
      id: 1,
      ts: 1001,
      league: 'L',
      category: 'Ring',
      statId: 'a',
      ratio: 2,
      totalBefore: 1,
      totalAfter: 3,
      accepted: 1,
    });
    expect([seed.value.badLines, seed.value.nullRows]).toEqual([1, 1]);
  });

  it('M2 review C-C1: a <day>.parquet that S18 compacted beside its day file is no seed file, 0 bad lines', async () => {
    const archive = new MemoryArchive(new FakeMonoClock());
    await write(archive, `${SEED_ROWS_STREAM}/2026-10-01.jsonl`, rowLine('a', 2, 200));
    await write(archive, `${SEED_ROWS_STREAM}/2026-10-01.parquet`, 'PAR1\u0000binary\nPAR1');
    await write(
      archive,
      `${SEED_SAMPLES_STREAM}/2026-10-01.jsonl`,
      sampleLine(1, 2, { accepted: true }),
    );
    await write(archive, `${SEED_SAMPLES_STREAM}/2026-10-01.parquet`, 'PAR1\nPAR1');

    const seed = await readSeed({ fs: archive, yieldMacrotask });
    if (!seed.ok) {
      throw new Error(seed.error.detail);
    }
    expect([seed.value.rows.length, seed.value.samples.length, seed.value.badLines]).toEqual([
      1, 1, 0,
    ]);
  });
});
