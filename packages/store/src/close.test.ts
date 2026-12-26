// @layer module. S5 R18, R19: close drains, flushes meta, flags a clean stop, truncates the WAL and frees the lock; an open after a kill is ready before quick_check, whose failure stops every write.
// eslint-disable-next-line no-restricted-imports -- the test reads the state file and its WAL back
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import Database from 'better-sqlite3';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import {
  itemHash,
  LeagueIdSchema,
  PRICE_RUN_VERSION,
  type Result,
} from '@exile-workbench/contracts';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { FakeMonoClock } from '../testing/fake-clocks.ts';
import { MemoryArchive } from '../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import { realMacrotask } from '../testing/real-macrotask.ts';
import { createAppender } from './archive/appender.ts';
import { createClose } from './close.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { acquireLock } from './lock.ts';
import { createMeta, MetaWriteError } from './meta/meta.ts';
import { openStore, type Store, type StoreOpenOptions } from './open.ts';
import { createPricing } from './pricing/pricing.ts';
import type { AskRecord } from './pricing/queries.ts';
import type { QuickCheckRun } from './quick-check.ts';
import { wrapReadConnection } from './read-conn.ts';
import { markCleanShutdown } from './store-game.ts';
import type { SqlOp } from './writer/ops.ts';
import { createWriter, type Writer } from './writer/writer.ts';

const WALL_START_MS = 1_761_000_000_000;
// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;
const SPIN_LIMIT = 2000;

const LEAGUE = LeagueIdSchema.parse('Standard');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

// Monotonic time moves only when a timer is set, short timers fire on the next macrotask.
const fakeClocks = (): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => WALL_START_MS + state.now,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      const timer = { live: true };
      state.now += ms;
      onMacrotask(() => {
        if (timer.live) {
          fn();
        }
      });
      return () => {
        timer.live = false;
      };
    },
  };
};

const optionsFor = (dataDir: string, quickCheck?: QuickCheckRun): StoreOpenOptions => ({
  dataDir,
  game: 'poe2',
  migrations: M1_FOLDERS,
  clocks: fakeClocks(),
  logger: silent,
  settingsSchemas: {},
  ...(quickCheck === undefined ? {} : { quickCheck }),
});

const ask = (n: number): AskRecord => ({
  kind: 'refused',
  ts: WALL_START_MS + n,
  runId: null,
  replayOf: null,
  league: LEAGUE,
  origin: 'panel',
  itemHash: itemHash(`item ${String(n)}`),
  itemText: `item ${String(n)}`,
  rung0Hash: null,
  category: null,
  status: null,
  answer: null,
  answerV: PRICE_RUN_VERSION,
  refusal: '{"error":"refused"}',
  searches: 0,
  fetches: 0,
  ...{ rulesV: null, ownKey: null },
});

const lockIsFree = async (dataDir: string): Promise<boolean> => {
  const lock = await acquireLock({ dataDir, clock: { monoMs: () => 0, sleep: async () => {} } });
  if (lock.ok) {
    lock.value.release();
  }
  return lock.ok;
};

const spinUntil = async (done: () => boolean): Promise<void> => {
  for (let n = 0; n < SPIN_LIMIT && !done(); n += 1) {
    await realMacrotask();
  }
  expect(done()).toBe(true);
};

const fileBytes = (path: string): string =>
  existsSync(path) ? readFileSync(path).toString('base64') : 'absent';

// A store opened in its own process, one durable write committed, then the process is killed.
const KILLED_SCRIPT = (dataDir: string): string => `
const { openStore } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'open.ts')).href)});
const { M1_FOLDERS } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'testing', 'migrated-db.ts')).href)});
const clocks = {
  nowMs: () => Date.now(),
  monoMs: () => performance.now(),
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
};
const logger = { info() {}, warn() {}, error() {} };
const opened = await openStore({ dataDir: ${JSON.stringify(dataDir)}, game: 'poe2', migrations: M1_FOLDERS, clocks, logger, settingsSchemas: {} });
if (!opened.ok) { process.stdout.write('failed ' + opened.error.code + '\\n'); process.exit(4); }
await opened.value.meta.putDurable('bank_snapshot:kill', 'before-kill');
process.stdout.write('ready\\n');
setInterval(() => opened, 60000);
`;

const openAndKill = async (dataDir: string): Promise<void> => {
  const child = spawnTracked(
    process.execPath,
    ['--input-type=module', '-e', KILLED_SCRIPT(dataDir)],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let out = '';
  let err = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString('utf8');
  });
  const exited = once(child, 'exit');
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on('data', () => {
      if (out.includes('ready\n')) {
        resolve();
      }
    });
    child.on('exit', () => {
      reject(new Error(`the store child ended before ready: ${out} ${err}`));
    });
  });
  child.kill('SIGKILL');
  await exited;
};

const PUT_KEY = 'bank_snapshot:close';

/** The R18 parts over one memory database whose first batch attempt fails with `SQLITE_BUSY`. */
const failingOnce = (failures = 1, logger: StoreLogger = silent) => {
  const clocks = fakeClocks();
  const db = migratedMemoryDb(M1_FOLDERS);
  const seen = { attempts: 0 };
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs: new MemoryArchive(new FakeMonoClock()),
    clocks,
    logger: silent,
    onResult: (succeeded, detail) => {
      late.writer?.noteAppend(succeeded, detail);
    },
  });
  const writer = createWriter({
    db,
    appender,
    clocks,
    logger: silent,
    fault: () => {
      seen.attempts += 1;
      return seen.attempts <= failures ? 'SQLITE_BUSY' : null;
    },
  });
  late.writer = writer;
  // The Store's refuse gate (R18 step 1), one macrotask slower than the writer: a put's next op is queued after the drain.
  const gate = { open: true };
  const slowerWriter = {
    submit: async (op: SqlOp) => {
      if (!gate.open) {
        return {
          ok: false,
          error: { code: 'store.write', detail: 'the store is closed' },
        } as const;
      }
      const result = await writer.submit(op);
      await realMacrotask();
      return result;
    },
    submitDurable: writer.submitDurable,
  };
  // Wired as the Store wires it: the gated layer for puts, the writer itself for follow-ups once close began.
  const meta = createMeta({
    db,
    reader: db,
    writer: slowerWriter,
    closeWriter: writer,
    clocks,
    logger: silent,
  });
  const close = createClose({
    refuse: () => {
      gate.open = false;
      meta.beginClose();
    },
    stopReads: async () => Promise.resolve(),
    stopTail: () => undefined,
    appendsSettled: async () => Promise.resolve(),
    writer,
    meta,
    markClean: async () => markCleanShutdown(meta),
    health: { refreshBytes: async () => Promise.resolve(), close: () => undefined },
    quickCheck: null,
    appender,
    db,
    readConn: wrapReadConnection(db, clocks, silent),
    clocks,
    logger,
  });
  return { db, seen, writer, meta, close, pricing: createPricing({ writer, readDb: db, clocks }) };
};

// Its slowest test takes 505 ms alone, 2318 ms held to 0.3 of a core (11.12.2026): about 3x that, stretched by the gate's load factor.
const TEST_TIMEOUT_MS = loadScaledMs(7000);

describe('store close', { timeout: TEST_TIMEOUT_MS }, () => {
  const made: string[] = [];
  const opened: Store[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-close-'));
    made.push(dir);
    return dir;
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('20 queued ops and a pending put are all in the file with store_clean_shutdown 1, no -wal file or a 0-byte one and daemon.lock free', async () => {
    const dataDir = tempDataDir();
    const path = join(dataDir, 'state-poe2.db');
    const first = await openStore(optionsFor(dataDir));
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    const store = first.value;

    const asks = Array.from({ length: 20 }, async (_, n) => store.pricing.recordAsk(ask(n)));
    store.meta.put('bank_snapshot:close', 'pending-value');
    expect(store.health().queued).toBe(21);
    const closing = store.close();
    // R18 step 1: an op handed after close began is refused.
    const late = await store.pricing.recordAsk(ask(99));
    await closing;

    expect((await Promise.all(asks)).every((result) => result.ok)).toBe(true);
    expect(late.ok ? 'ok' : late.error.code).toBe('store.write');
    const wal = `${path}-wal`;
    expect(!existsSync(wal) || statSync(wal).size === 0).toBe(true);
    expect(await lockIsFree(dataDir)).toBe(true);
    const raw = new Database(path, { readonly: true });
    try {
      expect(raw.prepare('SELECT count(*) FROM price_checks').pluck().get()).toBe(20);
      const value = raw.prepare('SELECT value FROM meta WHERE key = ?').pluck();
      expect(value.get('bank_snapshot:close')).toBe('pending-value');
      expect(value.get('store_clean_shutdown')).toBe('1');
    } finally {
      raw.close();
    }

    // A clean stop: the next open skips quick_check.
    const again = await openStore(optionsFor(dataDir));
    expect(again.ok).toBe(true);
    if (again.ok) {
      opened.push(again.value);
      expect(again.value.health().cleanStart).toBe(true);
      expect(again.value.health().quickCheck).toBe('skipped');
    }
  });

  it('20 ops and a pending put waiting behind one failed attempt commit on the close retry, a value put while that batch runs is dropped and counted', async () => {
    const h = failingOnce();
    // What the file holds when close closes it: a write landing later does not count.
    const atClose: { rows: unknown; put: unknown; clean: unknown }[] = [];
    const keepOpen = vi.spyOn(h.db, 'close').mockImplementation(() => {
      const value = h.db.prepare('SELECT value FROM meta WHERE key = ?').pluck();
      atClose.push({
        rows: h.db.prepare('SELECT count(*) FROM price_checks').pluck().get(),
        put: value.get(PUT_KEY),
        clean: value.get('store_clean_shutdown'),
      });
      return h.db;
    });
    const submitted: Promise<unknown>[] = Array.from({ length: 20 }, async (_, n) =>
      h.pricing.recordAsk(ask(n)),
    );
    h.meta.put(PUT_KEY, 'pending-value');
    // Runs in close's retry batch, after close began: edges, a put after close() is dropped and counted.
    const inBatch = h.writer.submit({
      kind: 'test.put-in-batch',
      bytes: 1,
      row: {},
      run: () => {
        h.meta.put(PUT_KEY, 'put-in-batch');
      },
    });
    await spinUntil(() => h.seen.attempts === 1);
    expect(h.writer.state()).toMatchObject({ queued: 22, writable: false });

    // The 30000 ms retry never fires on these clocks: only close's own retry commits the queue.
    const closed = { done: false };
    const closing = h.close().then(() => {
      closed.done = true;
    });
    await spinUntil(() => closed.done);
    await Promise.all([closing, inBatch, ...submitted]);

    expect(atClose).toEqual([{ rows: 20, put: 'pending-value', clean: '1' }]);
    expect(h.meta.counters()).toMatchObject({ stored: 1, failed: 1 });
    keepOpen.mockRestore();
    h.db.close();
  });

  it('during an outage that fails every attempt close resolves after one retry and logs the ops lost with the process', async () => {
    const errors: { obj: object; msg: string }[] = [];
    const h = failingOnce(Number.POSITIVE_INFINITY, {
      ...silent,
      error: (obj, msg) => errors.push({ obj, msg }),
    });
    const asks = Array.from({ length: 3 }, async (_, n) => h.pricing.recordAsk(ask(n)));
    await spinUntil(() => h.seen.attempts === 1);

    const closed = { done: false };
    const closing = h.close().then(() => {
      closed.done = true;
    });
    await spinUntil(() => closed.done);
    await Promise.all([closing, ...asks]);

    // Attempt 1 by the writer, 2 by close's one retry, 3 the clean flag's own durable write, then no more.
    expect(h.seen.attempts).toBe(3);
    expect(errors).toContainEqual({
      obj: { queued: 3 },
      msg: 'store close: queued ops lost with the process',
    });
  });

  it('an open after a kill reports ready before quick_check ends and a failing quick_check sets writable false, leaves the file unchanged and rejects the next op with store.corrupt', async () => {
    const dataDir = tempDataDir();
    const path = join(dataDir, 'state-poe2.db');
    await openAndKill(dataDir);
    const checks: string[] = [];
    const finish: { fn: ((outcome: Result<true, string>) => void) | null } = { fn: null };
    const fakeCheck: QuickCheckRun = async (checked) =>
      new Promise((resolve) => {
        checks.push(checked);
        finish.fn = resolve;
      });

    const reopened = await openStore(optionsFor(dataDir, fakeCheck));

    expect(reopened.ok).toBe(true);
    if (!reopened.ok) {
      return;
    }
    const store = reopened.value;
    opened.push(store);
    // Ready first: the open resolved while the check has not even started.
    expect(checks).toEqual([]);
    expect(store.health().cleanStart).toBe(false);
    expect(store.health().quickCheck).toBe('pending');
    expect(store.meta.get('bank_snapshot:kill')).toEqual({ ok: true, value: 'before-kill' });
    await spinUntil(() => checks.length === 1);
    expect(checks).toEqual([path]);
    expect(store.health().quickCheck).toBe('pending');
    const before = [fileBytes(path), fileBytes(`${path}-wal`)];

    finish.fn?.({ ok: false, error: '*** in database main *** Page 7: btreeInitPage() error 11' });
    await spinUntil(() => store.health().quickCheck === 'failed');

    expect(store.health().writable).toBe(false);
    const durable = await store.meta.putDurable('bank_snapshot:after', 'x').then(
      () => 'resolved',
      (error: unknown) => (error instanceof MetaWriteError ? error.storeError.code : 'other'),
    );
    expect(durable).toBe('store.corrupt');
    const recorded = await store.pricing.recordAsk(ask(1));
    expect(recorded.ok ? 'ok' : recorded.error.code).toBe('store.corrupt');
    expect(store.health().writable).toBe(false);
    expect([fileBytes(path), fileBytes(`${path}-wal`)]).toEqual(before);
    await store.close();
    opened.splice(0);
    // R19 holds through close: no checkpoint folds the WAL into the main file.
    expect([fileBytes(path), fileBytes(`${path}-wal`)]).toEqual(before);

    // Until restart: the failed check left the flag at 0, so the next open checks again, here for real.
    const restarted = await openStore(optionsFor(dataDir));
    expect(restarted.ok).toBe(true);
    if (restarted.ok) {
      opened.push(restarted.value);
      expect(restarted.value.health().cleanStart).toBe(false);
      await spinUntil(() => restarted.value.health().quickCheck !== 'pending');
      expect(restarted.value.health().quickCheck).toBe('ok');
      expect(restarted.value.health().writable).toBe(true);
    }
  });

  it('a failing quick_check with no read on the read connection before close leaves the main file and its WAL unchanged through close', async () => {
    const dataDir = tempDataDir();
    const path = join(dataDir, 'state-poe2.db');
    await openAndKill(dataDir);
    const failing: QuickCheckRun = async () =>
      Promise.resolve({ ok: false, error: 'fake corrupt' });

    const reopened = await openStore(optionsFor(dataDir, failing));

    assert(reopened.ok);
    const store = reopened.value;
    await spinUntil(() => store.health().quickCheck === 'failed');
    const before = [fileBytes(path), fileBytes(`${path}-wal`)];
    expect(before[1]).not.toBe('absent');

    await store.close();

    // R19: an idle read connection holds no lock, so the read-write close alone would checkpoint.
    expect([fileBytes(path), fileBytes(`${path}-wal`)]).toEqual(before);
  });
});
