// @layer module. S11 R1, R10, R21, R24, R25, AC1, AC11, AC22, AC25, AC26: the CLI over the fake old database and a test store.
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- the store's durable writer hops one real macrotask (S5 AC54), the loop yields one per page (R23)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import {
  createTestStore,
  exportPgFolders,
  fullSchemaFolders,
  type TestStore,
} from '@exile-workbench/store/testing';
import { createFakePg, oldPoe2Tables, type FakePg } from '../test/fake-pg.ts';
import { createFakeMono } from '../test/fake-mono.ts';
import { createMemoryImageFs, type MemoryImageFs } from './images/png.ts';
import { main, type MainDeps } from './main.ts';
import { openPgPort } from './pg/client.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const PASSWORD = 'pw-Secret-42';
const DATA_DIR = 'C:/data';
const ARGS = ['--data-dir', DATA_DIR, '--pg-password-file', 'C:/pw.txt'] as const;

type World = {
  readonly h: TestStore;
  readonly fake: FakePg;
  readonly images: MemoryImageFs;
  readonly out: string[];
  readonly err: string[];
  readonly deps: MainDeps;
};

const worldOf = (
  h: TestStore,
  opts: { readonly locked?: boolean; readonly wall?: () => number } = {},
): World => {
  const fake = createFakePg(oldPoe2Tables());
  const images = createMemoryImageFs();
  const out: string[] = [];
  const err: string[] = [];
  const deps: MainDeps = {
    openStore: async () =>
      Promise.resolve(
        opts.locked === true
          ? {
              ok: false,
              error: { code: 'store.locked', detail: `${DATA_DIR}/daemon.lock is held` },
            }
          : // main closes what it opened: the test store stays open across runs and is closed by the test.
            // S25 R4: the opened store's lock refuses a second open (the tool opens one store), its settings are the store's.
            {
              ok: true,
              value: {
                ...h.store,
                heldLock: () => ({ enlist: () => null }),
                settingsHandle: () => h.store.settings,
                close: async () => Promise.resolve(),
              },
            },
      ),
    openPg: async () =>
      openPgPort({ client: fake.factory, clocks: createFakeMono(), connectTimeoutMs: 10_000 }),
    readFile: async () => Promise.resolve(`${PASSWORD}\r\nsecond line\n`),
    imageFs: images,
    clocks: {
      nowMs: opts.wall ?? (() => h.wall.nowMs()),
      monoMs: () => h.mono.monoMs(),
      yieldMacrotask: async () => nextMacrotask(),
      setTimeout: (fn, ms) => h.mono.setTimeout(fn, ms),
    },
    setPriority: () => undefined,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  return { h, fake, images, out, err, deps };
};

/** Lets the store's writer and the pacer run on the fake clock, with their real macrotask hops. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 4000 && !state.done; i += 1) {
    await h.mono.advanceAsync(100);
    await nextMacrotask();
  }
  return pending;
};

const run = async (w: World, extra: readonly string[] = []): Promise<0 | 1 | 2> =>
  settle(w.h, main([...ARGS, ...extra], w.deps));

const ReportSchema = z.looseObject({
  v: z.literal(1),
  exit: z.number(),
  census: z.record(z.string(), z.json()),
  tables: z.array(z.looseObject({ table: z.string(), state: z.string() })),
  next: z.string().nullable(),
});

const reportOf = (w: World): z.infer<typeof ReportSchema> => {
  expect(w.out).toHaveLength(1);
  const parsed = parseJson(w.out[0] ?? '', ReportSchema, 'report');
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  return parsed.value;
};

const archiveText = (h: TestStore, file: string): string =>
  new TextDecoder().decode(h.archive.bytesOf(file) ?? new Uint8Array());

const RUNS_FILE = 'export-pg-runs/2026-11-01.jsonl';
const CHECKS_FILE = 'export-pg/agent_price_items/2026-11-01.jsonl';

describe('export-pg cli', () => {
  it('a held daemon.lock exits 2 store.locked with no PG statement after the catalog, and a state file without sales-watch/0002-sold-stamps.sql exits 2 with the start-the-daemon message and no write', async () => {
    const locked = worldOf(createTestStore({ folders: exportPgFolders(), now: NOON }), {
      locked: true,
    });
    expect(await run(locked)).toBe(2);
    expect(locked.err.join('')).toContain('store.locked');
    const afterCatalog = locked.fake.sent.slice(
      locked.fake.sent.findIndex((text) => text.includes("n.nspname = 'public'")) + 1,
    );
    expect(afterCatalog.filter((text) => text !== 'ROLLBACK')).toEqual([]);

    // A state file the daemon migrated before S12c: every folder but sales-watch, so no 0002-sold-stamps.sql.
    const beforeSalesWatch = fullSchemaFolders().filter(
      (folder) => folder.module !== 'sales-watch',
    );
    expect(beforeSalesWatch).toHaveLength(fullSchemaFolders().length - 1);
    const old = worldOf(createTestStore({ folders: beforeSalesWatch, now: NOON }));
    expect(await run(old)).toBe(2);
    expect(old.err.join('')).toContain('start the daemon once at this build, stop it, run again');
    expect(old.h.archive.counts().appends).toBe(0);
    expect(old.out).toEqual([]);
    await locked.h.store.close();
    await old.h.store.close();
  });

  it('a fixture run prints one JSON report line whose census is the census object of the same snapshot, appends the same object to export-pg-runs, and next names daemon --rebuild liquidity --data-dir <dir> on exit 0 and is null on exit 1', async () => {
    const w = worldOf(createTestStore({ folders: exportPgFolders(), now: NOON }));
    expect(await run(w)).toBe(0);
    const report = reportOf(w);
    expect(report.exit).toBe(0);
    expect(report.census['v']).toBe(1);
    expect(report.next).toBe(`daemon --rebuild liquidity --data-dir ${DATA_DIR}`);
    expect(archiveText(w.h, RUNS_FILE)).toBe(w.out[0]);
    // R1: the password reaches no output and no archive line.
    const archived = [RUNS_FILE, CHECKS_FILE].map((file) => archiveText(w.h, file)).join('');
    expect([...w.out, ...w.err, archived].join('')).not.toContain(PASSWORD);

    // One line gone from the stream: the re-verify differs and next is null.
    const kept = archiveText(w.h, CHECKS_FILE)
      .split('\n')
      .filter((line) => !line.includes('"id":5,'))
      .join('\n');
    w.h.archive.remove(CHECKS_FILE);
    await w.h.archive.append(CHECKS_FILE, new TextEncoder().encode(kept));
    const rerun = worldOf(w.h);
    const deps = { ...rerun.deps, imageFs: w.images };
    expect(await settle(w.h, main([...ARGS, '--verify-only'], deps))).toBe(1);
    expect(reportOf(rerun)).toMatchObject({ exit: 1, next: null });
    await w.h.store.close();
  });

  it('--verify-only after a complete export exits 0 with the archive, images and state file byte-unchanged, and after a stopped run exits 1 naming the table', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const first = worldOf(h);
    expect(await run(first)).toBe(0);
    const archived = [RUNS_FILE, CHECKS_FILE].map((file) => archiveText(h, file));
    const imageBytes = [...first.images.files.entries()].map(([k, v]) => [k, v.toString('hex')]);
    const checks = h.store.exportPg.exportedChecks();
    const appends = h.archive.counts().appends;

    const verifier = worldOf(h);
    const deps = { ...verifier.deps, imageFs: first.images };
    expect(await settle(h, main([...ARGS, '--verify-only'], deps))).toBe(0);
    expect([RUNS_FILE, CHECKS_FILE].map((file) => archiveText(h, file))).toEqual(archived);
    expect([...first.images.files.entries()].map(([k, v]) => [k, v.toString('hex')])).toEqual(
      imageBytes,
    );
    expect(h.store.exportPg.exportedChecks()).toEqual(checks);
    expect(h.archive.counts().appends).toBe(appends);

    // A run stopped mid-page: its last line never landed.
    const lines = archiveText(h, CHECKS_FILE)
      .split('\n')
      .filter((line) => line !== '');
    h.archive.remove(CHECKS_FILE);
    await h.archive.append(
      CHECKS_FILE,
      new TextEncoder().encode(`${lines.slice(0, -1).join('\n')}\n`),
    );
    const stopped = worldOf(h);
    expect(
      await settle(h, main([...ARGS, '--verify-only'], { ...stopped.deps, imageFs: first.images })),
    ).toBe(1);
    expect(
      reportOf(stopped).tables.filter((t) => t.state !== 'ok' && t.state !== 'absent'),
    ).toEqual([expect.objectContaining({ table: 'agent_price_items', state: 'differs' })]);
    await h.store.close();
  });

  it('a store close that throws after a clean run exits 2 and prints no report claiming exit 0', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const w = worldOf(h);
    const failingClose: MainDeps = {
      ...w.deps,
      openStore: async (opts) => {
        const opened = await w.deps.openStore(opts);
        return opened.ok
          ? {
              ok: true,
              value: {
                ...opened.value,
                close: async (): Promise<never> => Promise.reject(new Error('close failed')),
              },
            }
          : opened;
      },
    };
    expect(await settle(h, main([...ARGS], failingClose))).toBe(2);
    expect(w.out).toEqual([]);
    expect(w.err.join('')).toContain('export-pg did not finish: Error: close failed');
    await h.store.close();
  });

  it('an unexpected throw mid-run exits 2 with the reason on stderr and no report, leaves the page unstored, and the next run resumes to exit 0', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    const w = worldOf(h);
    const crashing: MainDeps = {
      ...w.deps,
      openStore: async (opts) => {
        const opened = await w.deps.openStore(opts);
        if (!opened.ok) {
          return opened;
        }
        const exportPg = {
          ...opened.value.exportPg,
          importPage: async (): Promise<never> =>
            Promise.reject(new RangeError('Invalid string length')),
        };
        return { ok: true, value: { ...opened.value, exportPg } };
      },
    };
    expect(await settle(h, main([...ARGS], crashing))).toBe(2);
    expect(w.err.join('')).toContain('export-pg did not finish: RangeError: Invalid string length');
    expect(w.out).toEqual([]);
    // The lines of the first page are on the stream, its op never stored: no watermark.
    expect(h.store.exportPg.watermark('agent_price_items')).toStrictEqual({
      ok: true,
      value: null,
    });
    expect(archiveText(h, CHECKS_FILE)).not.toBe('');

    const again = worldOf(h);
    expect(await run(again)).toBe(0);
    expect(reportOf(again).exit).toBe(0);
    await h.store.close();
  });

  it('a wall clock stepped back between pages gives each line its page exportedAt and every wait stays on the monotonic clock', async () => {
    const h = createTestStore({ folders: exportPgFolders(), now: NOON });
    // Each wall read is one second before the last.
    const wall = { at: NOON };
    const w = worldOf(h, {
      wall: () => {
        wall.at -= 1_000;
        return wall.at;
      },
    });
    expect(await run(w)).toBe(0);
    const ExportedAtSchema = z.looseObject({ exportedAt: z.number() });
    const stamps = ['agent_price_items', 'my_listings', 'merchant_sales'].map((table) => {
      const text = archiveText(h, `export-pg/${table}/2026-11-01.jsonl`);
      const values = text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => {
          const parsed = parseJson(line, ExportedAtSchema, 'line');
          return parsed.ok ? parsed.value.exportedAt : Number.NaN;
        });
      expect(new Set(values).size).toBe(1);
      return values[0] ?? Number.NaN;
    });
    // One page per table, each page a later, smaller wall read.
    expect(stamps[0]).toBeGreaterThan(stamps[1] ?? Number.POSITIVE_INFINITY);
    expect(stamps[1]).toBeGreaterThan(stamps[2] ?? Number.POSITIVE_INFINITY);
    await h.store.close();
  });
});
