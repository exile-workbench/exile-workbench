// @layer unit. S11 R7, R9, AC8: keyset pages after the watermark with no OFFSET, a full table whole, the image as its hash and length.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createFakePg, oldPoe2Tables, type FakeTables } from '../../test/fake-pg.ts';
import type { PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import { openPgPort } from './client.ts';
import type { PgPort } from './port.ts';
import { firstAfter, pageQuery, PAGE_ROWS, pngQuery } from './sql.ts';

const plannedOf = (
  over: Partial<PlannedTable> & Pick<PlannedTable, 'table' | 'key' | 'mode'>,
): PlannedTable => ({
  time: null,
  png: null,
  target: null,
  columns: over.key.map((name) => ({ name, type: 'int8', dims: 0 })),
  state: 'present',
  ...over,
});

const portOver = async (tables: FakeTables): Promise<{ port: PgPort; sent: string[] }> => {
  const fake = createFakePg(tables);
  const opened = await openPgPort({
    client: fake.factory,
    clocks: createFakeMono(),
    connectTimeoutMs: 10_000,
  });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  return { port: opened.value, sent: fake.sent };
};

/** Every page from `start`, each next page after the previous page's last key. */
const allPages = async (
  port: PgPort,
  t: PlannedTable,
  start: readonly JsonValue[] | null,
): Promise<readonly (readonly JsonValue[])[]> => {
  const pages: (readonly JsonValue[])[] = [];
  let after = start;
  for (;;) {
    const rows = await port.page(t, after, PAGE_ROWS);
    if (rows.length === 0) {
      return pages;
    }
    pages.push(rows.map((row) => row.key[0] ?? null));
    const last = rows.at(-1);
    after = last === undefined ? null : last.key;
  }
};

describe('page sql', () => {
  it('an append table with ids 1-1203 and watermark 700 reads pages 701-1200 and 1201-1203 by keyset with no OFFSET, and a full table of 1001 rows reads 3 pages whatever its watermark', async () => {
    const ids = (n: number): { id: number }[] =>
      Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
    const tables: FakeTables = {
      tables: {
        job_runs: { columns: [{ name: 'id', type: 'int8', dims: 0 }], rows: ids(1203) },
        item_scans: { columns: [{ name: 'id', type: 'int8', dims: 0 }], rows: ids(1001) },
      },
    };
    const { port, sent } = await portOver(tables);
    const append = plannedOf({ table: 'job_runs', key: ['id'], mode: 'append' });
    const pages = await allPages(port, append, firstAfter(append, 700));
    expect(pages.map((p) => [p[0], p.at(-1), p.length])).toStrictEqual([
      [701, 1200, 500],
      [1201, 1203, 3],
    ]);
    const full = plannedOf({ table: 'item_scans', key: ['id'], mode: 'full' });
    expect(firstAfter(full, 700)).toBeNull();
    expect((await allPages(port, full, firstAfter(full, 700))).map((p) => p.length)).toStrictEqual([
      500, 500, 1,
    ]);
    const reads = sent.filter(
      (text) => text.includes(' FROM "job_runs"') || text.includes(' FROM "item_scans"'),
    );
    expect(reads.some((text) => /OFFSET/iu.test(text))).toBe(false);
    expect(pageQuery(append, [700], PAGE_ROWS)).toMatchObject({
      text: 'SELECT "id" FROM "job_runs" WHERE "id" > $1 ORDER BY "id" LIMIT $2',
      values: [700, 500],
    });
    const composite = plannedOf({
      table: 'rates',
      key: ['ts', 'league', 'currency'],
      mode: 'full',
    });
    expect(pageQuery(composite, [1, 'L', 'c'], 500).text).toContain(
      'WHERE ("ts", "league", "currency") > ($1, $2, $3) ORDER BY "ts", "league", "currency" LIMIT $4',
    );
  });

  it("a png column is selected as encode(sha256(png), 'hex') and length(png), and the fetch selects one row's bytes by id", async () => {
    const vision = plannedOf({
      table: 'vision_samples',
      key: ['id'],
      mode: 'full',
      png: 'png',
      columns: [
        { name: 'id', type: 'int8', dims: 0 },
        { name: 'context', type: 'jsonb', dims: 0 },
        { name: 'png', type: 'bytea', dims: 0 },
      ],
    });
    const text = pageQuery(vision, null, 500).text;
    expect(text).toBe(
      'SELECT "id", "context"::text AS "context", encode(sha256("png"), \'hex\') AS "png__sha256", length("png") AS "png__bytes" FROM "vision_samples" ORDER BY "id" LIMIT $1',
    );
    expect(pngQuery(vision, 2)).toMatchObject({
      text: 'SELECT "png" AS png FROM "vision_samples" WHERE "id" = $1',
      values: [2],
    });
    const { port } = await portOver(oldPoe2Tables());
    const imageOnly = { ...vision, columns: vision.columns.filter((c) => c.name !== 'context') };
    const [first] = await port.page(imageOnly, null, 1);
    expect(first?.png).toStrictEqual({
      sha256: createHash('sha256').update('png-one').digest('hex'),
      bytes: 7,
    });
    expect(first?.row['png']).toStrictEqual(first?.png);
  });
});
