// @layer unit. S8 Task 1: every byte-copied ninja fixture is listed in PROVENANCE.md with its source and sha256, and the bytes still match.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only, the unlisted-file check needs the folder listing, every read goes through readFixture
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';

const FOLDER = 'packages/pricing/src/ninja/fixtures';
// Not copies: the table itself, the line-ending rule, this test, the hand-transcribed records of Task 9 and the
// hand-written exalted-quoted Currency overview (no such answer was ever recorded).
const NOT_COPIES: readonly string[] = [
  'PROVENANCE.md',
  '.gitattributes',
  'provenance.test.ts',
  'exchange-records.json',
  'poe2-exchange-currency-exalted.json',
] as const;
const ROW = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|$/;

type Row = { fixture: string; source: string; sha256: string };

const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const provenanceRows = (): Row[] =>
  readFixture(`${FOLDER}/PROVENANCE.md`)
    .split('\n')
    .map((line) => ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, fixture = '', source = '', hash = '']) => ({ fixture, source, sha256: hash }));

const copiedFiles = (): string[] => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && !NOT_COPIES.includes(d.name))
    .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join('/'))
    .sort(ordinal);
};

describe('ninja fixtures', () => {
  it('every copied file is listed in PROVENANCE.md with its source and sha256, each listed hash equals the file bytes, no copied file is unlisted and no listed file is missing', () => {
    const rows = provenanceRows();
    expect(rows).toHaveLength(22);
    expect(rows.map((r) => r.fixture).sort(ordinal)).toEqual(copiedFiles());
    for (const row of rows) {
      expect(row.source, row.fixture).toMatch(
        /^service-dotnet\/tests\/fixtures\/(ninja|poe2)\/[^/]+$/,
      );
      expect(sha256(readFixture(`${FOLDER}/${row.fixture}`)), row.fixture).toBe(row.sha256);
    }
    expect(rows.find((r) => r.fixture === 'poe2-exchange-currency.json')?.sha256).toBe(
      'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
    );
  });

  it('the two stash overviews equal the sha256 PROVENANCE.md names', () => {
    const rows = provenanceRows();
    const want = {
      'poe2-stash-unique-flasks.json':
        '569be5569c24caf9195258422a9ae3cdb4fa6c8a3d5f46058236c9da88a901ab',
      'poe2-stash-unique-weapons.json':
        'fdac79d6814cc606c82169961ddc18cc8d3a83820eac92fc23acce1cec19a31c',
    } as const;
    for (const [fixture, hash] of Object.entries(want)) {
      expect(rows.find((r) => r.fixture === fixture)?.sha256, fixture).toBe(hash);
      expect(sha256(readFixture(`${FOLDER}/${fixture}`)), fixture).toBe(hash);
    }
  });
});
