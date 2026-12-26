// @layer module. S9 R18, R21, AC24: the read worker entry on real worker threads over a temp state file, through the node worker port and the read pool.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes a temp state file
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { openReadConnection } from '../read-conn.ts';
import { createNodeWorkerPort } from './node-worker.ts';
import { createReadPool } from './pool.ts';
import type { ReadAnswer, WorkerHandle, WorkerPort } from './protocol.ts';
import { HEAVY_READS } from './registry.ts';
import { defineHeavyRead } from './types.ts';
import { answerRequest, openWorkerDb } from './worker.ts';
import { z } from 'zod';

const PARAMS = { table: 'listing_snapshots' } as const;

type Tracked = { readonly handle: WorkerHandle; readonly exit: Promise<number> };

const silent = (): StoreLogger => ({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
});

const clocks = (): StoreClocks => fakeStoreClocks(new FakeWallClock(), new FakeMonoClock());

const firstAnswer = async (handle: WorkerHandle): Promise<ReadAnswer> =>
  new Promise((resolve) => {
    handle.onAnswer(resolve);
  });

// Its slowest test takes 737 ms alone, 3545 ms held to 0.3 of a core (11.12.2026): about 3x that, stretched by the gate's load factor.
const TEST_TIMEOUT_MS = loadScaledMs(11_000);

describe('read worker', { timeout: TEST_TIMEOUT_MS }, () => {
  // The source entry: Node strips its types in the worker thread too.
  const workerUrl = new URL('./worker.ts', import.meta.url);
  const made: string[] = [];
  const started: Tracked[] = [];

  // A few rows in a temp state file: the one table rebuild.countsByFile reads.
  const stateFile = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-read-worker-'));
    made.push(dir);
    const path = join(dir, 'state-poe2.db');
    const db = new Database(path);
    db.exec(
      'CREATE TABLE listing_snapshots (listing_id TEXT NOT NULL, archive_file TEXT NOT NULL)',
    );
    const insert = db.prepare('INSERT INTO listing_snapshots VALUES (?, ?)');
    for (const [listing, file] of [
      ['l1', 'trade-2026-10-29.jsonl'],
      ['l2', 'trade-2026-10-29.jsonl'],
      ['l3', 'trade-2026-10-30.jsonl'],
    ] as const) {
      insert.run(listing, file);
    }
    db.close();
    return path;
  };

  // The node port with every spawned worker tracked, so each one is terminated and awaited before the test ends.
  const trackedPort = (path: string): WorkerPort => {
    const port = createNodeWorkerPort({ url: workerUrl, path });
    return {
      spawn: () => {
        const handle = port.spawn();
        const exit = new Promise<number>((resolve) => {
          handle.onExit(resolve);
        });
        started.push({ handle, exit });
        return handle;
      },
    };
  };

  afterEach(async () => {
    const workers = started.splice(0);
    for (const { handle } of workers) {
      handle.terminate();
    }
    await Promise.all(workers.map(async ({ exit }) => exit));
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the registered read rebuild.countsByFile over a temp state file answers through a real worker thread deep-equal to the same run on the main connection, and an unknown name answers store.read naming it', async () => {
    const path = stateFile();
    const main = openReadConnection(path, clocks(), silent());
    if (!main.ok) {
      throw new Error(main.error.detail);
    }
    const expected = HEAVY_READS['rebuild.countsByFile']?.run(main.value.db, PARAMS);
    main.value.close();
    expect(expected).toEqual([
      { file: 'trade-2026-10-29.jsonl', rows: 2 },
      { file: 'trade-2026-10-30.jsonl', rows: 1 },
    ]);

    const pool = createReadPool({
      port: trackedPort(path),
      clocks: clocks(),
      logger: silent(),
      onLongRead: () => undefined,
    });
    expect(await pool.run('rebuild.countsByFile', PARAMS)).toEqual({ ok: true, value: expected });
    expect(await pool.run('test.nope', {})).toEqual({
      ok: false,
      error: { code: 'store.read', detail: 'unknown heavy read test.nope' },
    });
    expect(started).toHaveLength(1);
    await pool.stop();
  });

  it('the worker opens only workerData.path, readonly with query_only 1, refuses a write, and its answer carries the read ms', async () => {
    const path = stateFile();
    const db = openWorkerDb(path);
    expect(db.readonly).toBe(true);
    expect(db.pragma('query_only', { simple: true })).toBe(1);
    expect(() => db.exec("INSERT INTO listing_snapshots VALUES ('l4', 'x')")).toThrow(/readonly/iu);

    const write = defineHeavyRead({
      name: 'test.write',
      sample: null,
      params: z.null(),
      run: (handle) => handle.prepare("INSERT INTO listing_snapshots VALUES ('l5', 'x')").run(),
    });
    let tick = 5;
    const now = (): number => {
      tick += 1200;
      return tick;
    };
    const refused = answerRequest(
      { db, registry: { 'test.write': write }, now },
      { id: 7, name: 'test.write', params: null },
    );
    expect(refused).toMatchObject({ id: 7, ok: false, ms: 1200 });
    expect(refused.ok ? '' : refused.message).toMatch(/test\.write.*readonly/iu);
    expect(answerRequest({ db, registry: {}, now }, { name: 'x' })).toMatchObject({
      id: -1,
      ok: false,
    });
    db.close();

    const missing = join(path, '..', 'missing.db');
    expect(() => openWorkerDb(missing)).toThrow();
    trackedPort(missing).spawn();
    expect(await started[0]?.exit).toBe(1);
    expect(existsSync(missing)).toBe(false);

    const worker = trackedPort(path).spawn();
    const answer = firstAnswer(worker);
    // eslint-disable-next-line no-restricted-properties -- the read's ms is bounded by the round trip the test times itself
    const postedAt = performance.now();
    worker.post({ id: 1, name: 'rebuild.countsByFile', params: PARAMS });
    const got = await answer;
    // eslint-disable-next-line no-restricted-properties -- see postedAt
    const roundTripMs = performance.now() - postedAt;
    expect(got).toMatchObject({ id: 1, ok: true });
    expect(got.ms).toBeGreaterThan(0);
    // The read runs inside the round trip: a bound by it, never a fixed ms a loaded machine can pass.
    expect(got.ms).toBeLessThanOrEqual(roundTripMs);
  });

  it('a size-2 pool runs two reads at once on two real threads, both answer, and terminate() exits each worker with code 1', async () => {
    const path = stateFile();
    const pool = createReadPool({
      port: trackedPort(path),
      size: 2,
      clocks: clocks(),
      logger: silent(),
      onLongRead: () => undefined,
    });
    const first = pool.run('rebuild.countsByFile', PARAMS);
    const second = pool.run('rebuild.countsByFile', PARAMS);
    expect(started).toHaveLength(2);
    const answers = await Promise.all([first, second]);
    expect(answers).toEqual([
      { ok: true, value: [expect.anything(), expect.anything()] },
      { ok: true, value: [expect.anything(), expect.anything()] },
    ]);
    expect(pool.workers()).toBe(2);

    await pool.stop();
    expect(await Promise.all(started.map(async ({ exit }) => exit))).toEqual([1, 1]);
    expect(pool.workers()).toBe(0);
  });
});
