// @layer unit. S11 R2, AC3: the read-only guard refuses every statement but SELECT, SET, SHOW, BEGIN and ROLLBACK unsent, and a recorded run opens and closes its snapshot. S36 R2, AC2: the PoE1 source guard.
import { describe, expect, it } from 'vitest';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createFakePg, oldPoe2Tables, type FakePg } from '../../test/fake-pg.ts';
import { createMemoryImageFs, type MemoryImageFs } from '../images/png.ts';
import { main, type MainDeps } from '../main.ts';
import { checkCatalog } from '../map/catalog.ts';
import { openPgPort } from './client.ts';
import { checkSource, firstKeyword, judgeStatement, SOURCE_QUERIES } from './guard.ts';
import { PgRefused } from './port.ts';

const WRITES = ['INSERT', 'UPDATE', 'DELETE', 'COPY', 'CREATE', 'COMMIT', 'VACUUM'] as const;
const ALLOWED = /^(?:SELECT|SET|SHOW|BEGIN|ROLLBACK)\b/u;

describe('read-only guard', () => {
  it('INSERT, UPDATE, DELETE, COPY, CREATE, COMMIT and VACUUM are refused unsent, and a recorded fake run sends only SELECT, SET, SHOW, BEGIN and ROLLBACK with the three settings, the pg_stat_activity count and one BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY first and one ROLLBACK last, and a pg_stat_activity count of 1 answers pg.busy before the first page', async () => {
    for (const word of WRITES) {
      expect(judgeStatement(`${word} something`)).toStrictEqual({
        ok: false,
        keyword: word.toLowerCase(),
      });
    }
    expect(firstKeyword('  -- a note\n /* block */ select 1')).toBe('select');
    expect(judgeStatement('/* hidden */ DELETE FROM t').ok).toBe(false);
    expect(judgeStatement('-- only a comment').ok).toBe(false);

    const mono = createFakeMono();
    const fake = createFakePg(oldPoe2Tables());
    const opened = await openPgPort({
      client: fake.factory,
      clocks: mono,
      connectTimeoutMs: 10_000,
    });
    if (!opened.ok) {
      throw new Error(opened.error.detail);
    }
    const port = opened.value;
    for (const word of WRITES) {
      await expect(port.select(`${word} INTO t VALUES (1)`)).rejects.toBeInstanceOf(PgRefused);
    }
    expect(fake.sent.some((text) => WRITES.some((word) => text.startsWith(word)))).toBe(false);

    const checked = checkCatalog(await port.catalog());
    if (!checked.ok) {
      throw new Error(checked.reason);
    }
    const present = checked.plan.filter((t) => t.state === 'present');
    for (const t of present) {
      await port.page(t, null, 500);
      await port.stats(t);
    }
    const vision = present.find((t) => t.table === 'vision_samples');
    if (vision === undefined) {
      throw new Error('no vision_samples');
    }
    expect((await port.png(vision, 1)).toString()).toBe('png-one');
    await port.close();

    expect(fake.sent.every((text) => ALLOWED.test(text))).toBe(true);
    expect(fake.sent.slice(0, 5)).toStrictEqual([
      'SET default_transaction_read_only = on',
      'SET statement_timeout = 120000',
      "SET application_name = 'ew-export-pg'",
      "SELECT count(*) AS count FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'",
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    ]);
    expect(fake.sent.filter((text) => text.startsWith('BEGIN'))).toHaveLength(1);
    expect(fake.sent.filter((text) => text === 'ROLLBACK')).toHaveLength(1);
    expect(fake.sent.at(-1)).toBe('ROLLBACK');
    expect(fake.ended()).toBe(true);

    const busy = createFakePg(oldPoe2Tables(), { busy: 1 });
    const refused = await openPgPort({
      client: busy.factory,
      clocks: mono,
      connectTimeoutMs: 10_000,
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'pg.busy' } });
    expect(busy.sent.some((text) => text.startsWith('BEGIN') || text.includes(' FROM "'))).toBe(
      false,
    );
    expect(busy.ended()).toBe(true);
  });
});

type SourceWorld = {
  readonly fake: FakePg;
  readonly deps: MainDeps;
  readonly out: string[];
  readonly err: string[];
  readonly images: MemoryImageFs;
  readonly stores: () => number;
};

/** A main run over the fake database whose current_database() is `name` and whose meta game row is `stamp`. */
const sourceWorld = (name: string, stamp: string | null): SourceWorld => {
  const fake = createFakePg(oldPoe2Tables(), {
    selects: {
      [SOURCE_QUERIES.database]: [{ name }],
      [SOURCE_QUERIES.stamp]: stamp === null ? [] : [{ value: stamp }],
    },
  });
  const out: string[] = [];
  const err: string[] = [];
  const images = createMemoryImageFs();
  const state = { stores: 0 };
  const deps: MainDeps = {
    openStore: async () => {
      state.stores += 1;
      return Promise.resolve({ ok: false, error: { code: 'store.locked', detail: 'held' } });
    },
    openPg: async () =>
      openPgPort({ client: fake.factory, clocks: createFakeMono(), connectTimeoutMs: 10_000 }),
    readFile: async () => Promise.resolve('pw\n'),
    imageFs: images,
    clocks: {
      nowMs: () => 0,
      monoMs: () => 0,
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: () => () => undefined,
    },
    setPriority: () => undefined,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  return { fake, deps, out, err, images, stores: () => state.stores };
};

const POE1 = [
  '--game',
  'poe1',
  '--data-dir',
  'C:/data',
  '--pg-password-file',
  'C:/pw.txt',
] as const;

describe('PoE1 source guard', () => {
  it('a database ending in _poe2 or a meta game stamp of poe2 exits 2 pg.wrong-game with no line, file or row, an absent stamp and poe1 pass, and --game poe2 keeps the _poe2 rule', async () => {
    // Named on the command line: refused before any connect.
    const named = sourceWorld('apt_archive_poe2', null);
    expect(await main([...POE1, '--pg-database', 'apt_archive_poe2'], named.deps)).toBe(2);
    expect(named.fake.connects()).toBe(0);
    expect(named.err.join('')).toContain('pg.wrong-game');

    // The database PostgreSQL answers for is what counts, whatever --pg-database said.
    for (const [name, stamp] of [
      ['apt_archive_poe2', null],
      ['apt_archive', 'poe2'],
      ['apt_archive', ''],
    ] as const) {
      const w = sourceWorld(name, stamp);
      expect(await main(POE1, w.deps)).toBe(2);
      expect(w.err.join('')).toContain('pg.wrong-game');
      expect(w.stores()).toBe(0);
      expect(w.out).toEqual([]);
      expect(w.images.files.size).toBe(0);
      expect(w.fake.sent.some((text) => text.includes(' FROM "'))).toBe(false);
      expect(w.fake.sent.at(-1)).toBe('ROLLBACK');
      // Both reads ran inside the snapshot.
      const begin = w.fake.sent.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      expect(begin).toBeGreaterThan(-1);
      expect(w.fake.sent.indexOf(SOURCE_QUERIES.database)).toBeGreaterThan(begin);
    }

    // An absent stamp and poe1 pass the guard: the run goes on to the store (here held, store.locked).
    for (const stamp of [null, 'poe1'] as const) {
      const w = sourceWorld('apt_archive', stamp);
      expect(await main(POE1, w.deps)).toBe(2);
      expect(w.err.join('')).not.toContain('pg.wrong-game');
      expect(w.err.join('')).toContain('store.locked');
      expect(w.stores()).toBe(1);
      expect(w.fake.sent).toContain(SOURCE_QUERIES.stamp);
    }

    // No database name answered: refused, never assumed.
    const nameless = createFakePg(oldPoe2Tables());
    const port = await openPgPort({
      client: nameless.factory,
      clocks: createFakeMono(),
      connectTimeoutMs: 10_000,
    });
    if (!port.ok) {
      throw new Error(port.error.detail);
    }
    expect(await checkSource('poe1', port.value.select)).toMatchObject({ code: 'pg.wrong-game' });
    // PoE2 sends no source read at all: its statements stay S11's.
    const before = nameless.sent.length;
    expect(await checkSource('poe2', port.value.select)).toBeNull();
    expect(nameless.sent).toHaveLength(before);
    await port.value.close();

    // --game poe2 and no --game keep the _poe2 name rule, before any connect.
    for (const game of [['--game', 'poe2'], []] as const) {
      const w = sourceWorld('apt_archive', null);
      expect(
        await main(
          [
            ...game,
            '--data-dir',
            'C:/data',
            '--pg-password-file',
            'C:/pw.txt',
            '--pg-database',
            'apt_archive',
          ],
          w.deps,
        ),
      ).toBe(2);
      expect(w.fake.connects()).toBe(0);
      expect(w.err.join('')).toContain('is not a PoE2 archive (it must end in _poe2)');
    }
  });
});
