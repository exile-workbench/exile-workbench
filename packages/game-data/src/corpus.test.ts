// @layer unit. S6 Task 3: the PoE2 corpus is a byte copy of the old pricer's, every file listed in SOURCE.md with its source and sha256.
import { createHash } from 'node:crypto';
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';

const FOLDER = 'packages/game-data/test/fixtures/poe2';
const OLD_COMMIT = '6348fa105c959180e2e292a2d7d35c283bf39de6';
const ROW = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|$/;
// Each local folder and the old repo folder it copies.
const SOURCES: Readonly<Record<string, string>> = {
  items: 'contract-fixtures/poe2/items',
  expected: 'contract-fixtures/poe2/expected',
  tfx: 'service-dotnet/tests/fixtures/poe2',
} as const;

const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

type Row = { fixture: string; source: string; sha256: string };

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const sourceRows = (sourceMd: string): Row[] =>
  sourceMd
    .split('\n')
    .map((line) => ROW.exec(line.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, fixture = '', source = '', hash = '']) => ({ fixture, source, sha256: hash }));

const namesIn = (rows: readonly Row[], folder: string): string[] =>
  rows
    .filter((r) => r.fixture.startsWith(`${folder}/`))
    .map((r) => r.fixture.slice(folder.length + 1));

describe('corpus', () => {
  it('251 item files (250 texts and sources.json) each text with an expected file, 68 tfx texts are present, and SOURCE.md names the old path and commit', () => {
    const sourceMd = readFixture(`${FOLDER}/SOURCE.md`);
    expect(sourceMd).toContain('`old-pricer/`');
    expect(sourceMd).toContain(`\`${OLD_COMMIT}\``);

    const rows = sourceRows(sourceMd);
    expect(rows).toHaveLength(569);

    const items = namesIn(rows, 'items');
    const texts = items.filter((n) => n.endsWith('.txt'));
    expect(items).toHaveLength(251);
    expect(texts).toHaveLength(250);
    expect(items.filter((n) => !n.endsWith('.txt'))).toEqual(['sources.json']);
    const expected = namesIn(rows, 'expected');
    expect(expected.toSorted(ordinal)).toEqual(
      texts.map((n) => n.replace(/\.txt$/, '.json')).toSorted(ordinal),
    );

    const tfx = namesIn(rows, 'tfx');
    expect(tfx.filter((n) => n.endsWith('.txt'))).toHaveLength(68);
    expect(tfx).toEqual(
      expect.arrayContaining(['ring-rare.txt', 'ring-normal.txt', 'waystone-rare.txt']),
    );

    for (const row of rows) {
      const [folder = '', ...rest] = row.fixture.split('/');
      expect(row.source, row.fixture).toBe(`${SOURCES[folder] ?? '?'}/${rest.join('/')}`);
      expect(sha256(readFixture(`${FOLDER}/${row.fixture}`)), row.fixture).toBe(row.sha256);
    }
  });
});
