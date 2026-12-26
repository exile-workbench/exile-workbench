// @layer module. S36 AC16 (R1-R15): the whole tool over the old-poe1 fixture, the fake PG port its only seam to PostgreSQL; a second run changes nothing; a PoE2 run over S11's fixture stays S11's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createFakePg, oldPoe2Tables } from '../../test/fake-pg.ts';
import {
  DATA_DIR,
  oldPoe1Tables,
  poe1World,
  reportOf,
  runPoe1,
  settleOn,
} from '../../test/poe1-world.ts';
import { main } from '../main.ts';
import { openPgPort } from '../pg/client.ts';
import { SOURCE_QUERIES } from '../pg/guard.ts';
import { STASH_HEADERS_SQL } from './export-stash.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const DAY_FILE = '2026-11-01.jsonl';
const STATEMENTS = /^(?:SELECT|SET|SHOW|BEGIN|ROLLBACK)\b/u;

const linesOf = (h: TestStore, table: string): number =>
  new TextDecoder()
    .decode(h.archive.bytesOf(`export-pg/${table}/${DAY_FILE}`) ?? new Uint8Array())
    .split('\n')
    .filter((line) => line !== '').length;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('whole PoE1 run', () => {
  it('over the old-poe1 fixture a poe1 run exits 0 with every stream, image and row, verification exit 0, next naming poe1, no HTTP request and only the fake PG port; a second run changes nothing; and a poe2 run over S11s fixture is unchanged', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const first = poe1World(h);
    expect(await runPoe1(first)).toBe(0);
    const report = reportOf(first);
    expect(report).toMatchObject({
      exit: 0,
      game: 'poe1',
      next: `daemon --rebuild liquidity --game poe1 --data-dir ${DATA_DIR}`,
    });
    expect(report.targets.filter((t) => t.state !== 'ok')).toEqual([]);
    expect(report.targets.map((t) => t.target)).toEqual(
      expect.arrayContaining([
        'price_checks',
        'listing_snapshots',
        'stash_tabs',
        'stash_snapshots',
      ]),
    );
    // Every old table's rows as lines, every image once.
    for (const [table, data] of Object.entries(oldPoe1Tables().tables)) {
      if (table !== 'schemaversions') {
        expect([table, linesOf(h, table)]).toEqual([table, data.rows.length]);
      }
    }
    expect(first.images.files.size).toBe(2);
    expect(first.fake.connects()).toBe(1);
    expect(first.fake.sent.filter((text) => !STATEMENTS.test(text))).toEqual([]);

    // Verification alone, then a second export: no row lands twice.
    const verify = poe1World(h, { images: first.images });
    expect(await runPoe1(verify, ['--verify-only'])).toBe(0);
    const again = poe1World(h, { images: first.images });
    expect(await runPoe1(again)).toBe(0);
    expect(reportOf(again).tables.filter((t) => Object.keys(t.inserted).length > 0)).toEqual([]);
    await h.store.close();

    // PoE2: S11's report, no game member, S11's next, no source read.
    const p2 = createTestStore({ folders: exportPgFolders(), now: NOON });
    const fake = createFakePg(oldPoe2Tables());
    const out: string[] = [];
    const exit = await settleOn(
      p2,
      main(['--data-dir', DATA_DIR, '--pg-password-file', 'C:/pw.txt'], {
        ...poe1World(p2).deps,
        openPg: async () =>
          openPgPort({ client: fake.factory, clocks: createFakeMono(), connectTimeoutMs: 10_000 }),
        stdout: (text) => out.push(text),
      }),
    );
    expect(exit).toBe(0);
    expect(out[0]).not.toContain('"game"');
    expect(out[0]).toContain(`"next":"daemon --rebuild liquidity --data-dir ${DATA_DIR}"`);
    expect(fake.sent).not.toContain(SOURCE_QUERIES.database);
    expect(fake.sent).not.toContain(STASH_HEADERS_SQL);
    await p2.store.close();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
