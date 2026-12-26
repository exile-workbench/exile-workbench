// @layer module (a contract pin). S18 R14, AC15: every table and column the snapshot loader reads exists in db.generated.ts with the pinned type.
// eslint-disable-next-line no-restricted-imports -- AC15 reads the generated schema file the codegen writes (S18 R14)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHECK_PAGES } from './repeats.ts';
import { SNAPSHOT_READS } from './snapshot-rows.ts';

const GENERATED = fileURLToPath(new URL('../generated/db.generated.ts', import.meta.url));

const pascal = (table: string): string =>
  table
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');

/** The `name: type` members of `export interface <Name> { ... }`. */
const membersOf = (source: string, name: string): Record<string, string> => {
  const start = source.indexOf(`export interface ${name} {`);
  if (start < 0) {
    return {};
  }
  const body = source.slice(start, source.indexOf('\n}', start));
  return Object.fromEntries(
    body
      .split('\n')
      .slice(1)
      .map((l) => /^\s+(\w+): (.+);$/.exec(l))
      .flatMap((m) => (m?.[1] === undefined || m[2] === undefined ? [] : [[m[1], m[2]]])),
  );
};

describe('snapshot columns', () => {
  it('every table and column the loader reads exists in db.generated.ts with its type', () => {
    const source = readFileSync(GENERATED, 'utf8');
    expect(SNAPSHOT_READS.map((r) => r.table)).toEqual([
      'price_checks',
      'market_watch_runs',
      'market_vanishes',
      'merchant_sales',
      'listing_snapshots',
    ]);
    for (const read of [...SNAPSHOT_READS, CHECK_PAGES]) {
      const members = membersOf(source, pascal(read.table));
      expect({
        table: read.table,
        columns: Object.fromEntries(Object.keys(read.reads).map((c) => [c, members[c]])),
      }).toEqual({
        table: read.table,
        columns: read.reads,
      });
    }
    expect(SNAPSHOT_READS[0]?.reads).toMatchObject({ answer_v: 'number | null' });
    expect(SNAPSHOT_READS[3]?.reads).toMatchObject({ archive_file: 'string' });
  });
});
