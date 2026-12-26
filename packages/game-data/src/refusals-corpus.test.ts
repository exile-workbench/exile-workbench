// @layer module. S19 R1, AC1: the refusal corpus holds 52 byte copies of the old archive's refused panel asks, each listed in SOURCE.md with its row and a sha256 equal to the file's bytes.
// eslint-disable-next-line no-restricted-imports -- S19 AC1 lists the corpus folder and hashes each file's bytes, which readFixture (a decoded string) cannot
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SOURCE_ROW, sourceRows } from './refusals-source.ts';

const REFUSALS = fileURLToPath(new URL('../test/fixtures/poe2/refusals/', import.meta.url));

const sha256Of = (file: string): string =>
  createHash('sha256')
    .update(readFileSync(join(REFUSALS, file)))
    .digest('hex');

describe('refusal corpus', () => {
  it('52 txt files have an old:agent_price_items row naming their row id, time and error, price_checks rows pass uncounted, and every listed sha256 equals the file bytes, no txt file unlisted and no row without a file', () => {
    const sourceMd = readFileSync(join(REFUSALS, 'SOURCE.md'), 'utf8');
    const tableLines = sourceMd.split('\n').filter((line) => line.startsWith('| `'));
    expect(tableLines.filter((line) => !SOURCE_ROW.test(line))).toEqual([]);

    const rows = sourceRows(sourceMd);
    expect(rows).toHaveLength(tableLines.length);
    const texts = readdirSync(REFUSALS).filter((name) => name.endsWith('.txt'));
    const listed = rows.map((row) => row.file);
    expect(new Set(texts)).toEqual(new Set(listed));
    expect(new Set(listed).size).toBe(listed.length);

    const old = rows.filter((row) => row.source === 'old:agent_price_items');
    expect(old).toHaveLength(52);
    expect(texts).toHaveLength(52 + rows.length - old.length);
    for (const row of old) {
      expect(row.file).toBe(`${String(row.rowId)}.txt`);
      expect(row.tsMs).toBeGreaterThan(0);
      expect(row.error).not.toBe('');
    }
    for (const row of rows.filter((r) => r.source === 'price_checks')) {
      expect(row.file).toBe(`price-checks-${String(row.rowId)}.txt`);
    }
    expect(rows.filter((row) => sha256Of(row.file) !== row.sha256).map((row) => row.file)).toEqual(
      [],
    );
  });

  it('a pipe inside an error is read back unescaped and a price_checks row parses', () => {
    const md = [
      '| `7.txt` | `old:agent_price_items` | 7 | 1700000000000 | `a \\| b` | `' +
        'a'.repeat(64) +
        '` |',
      '| `price-checks-3.txt` | `price_checks` | 3 | 1700000000001 | `refused` | `' +
        'b'.repeat(64) +
        '` |',
      '| `9.txt` | `other` | 9 | 1 | `x` | `' + 'c'.repeat(64) + '` |',
    ].join('\n');
    expect(sourceRows(md)).toEqual([
      {
        file: '7.txt',
        source: 'old:agent_price_items',
        rowId: 7,
        tsMs: 1700000000000,
        error: 'a | b',
        sha256: 'a'.repeat(64),
      },
      {
        file: 'price-checks-3.txt',
        source: 'price_checks',
        rowId: 3,
        tsMs: 1700000000001,
        error: 'refused',
        sha256: 'b'.repeat(64),
      },
    ]);
  });
});
