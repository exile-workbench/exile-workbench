// The durability measurement program (S9 R39): putDurable under synchronous FULL against NORMAL on a snapshot copy of the live state file. Runs once, in the user's benchmark window, never from a test, gate leg or script.
// eslint-disable-next-line no-restricted-imports -- S9 R39: the game process check lists processes through tasklist
import { execFile } from 'node:child_process';
// eslint-disable-next-line no-restricted-imports -- S9 R39: the live file check, the temp data folder and the results section
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, resolve } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- S9 R39: the real writer's timer adapter
import { setImmediate as nextMacrotask, setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, QueryIdSchema, type Result } from '@exile-workbench/contracts';
import type { Appender } from '../src/archive/appender.ts';
import type { TradeArchiveRecord } from '../src/archive/types.ts';
import type { StoreClocks, StoreLogger } from '../src/deps.ts';
import { createMeta, type Meta } from '../src/meta/meta.ts';
import { snapshotStateFile } from '../src/snapshot/snapshot.ts';
import { ingestOp } from '../src/trade/ingest.ts';
import { createWriter, type Writer } from '../src/writer/writer.ts';
import type { SqlOp } from '../src/writer/ops.ts';
import { decide, percentile, type DurabilityNumbers } from './decide.ts';

const BLOCKS = 10;
const CALLS_PER_BLOCK = 100;
const ARMS = [false, true] as const;
const KEY = 'bench:put-durable-full';
const FETCH_FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
const LEAGUE_NAME = 'Rise of the Abyssal';
const GAME_IMAGE = /^PathOfExile/iu;
const FIRST_CSV_FIELD = /^"([^"]+)"/u;
const TASKLIST_TIMEOUT_MS = 10_000;
// The Windows system binary, named once: knip reads a literal command as an unlisted npm binary.
const TASKLIST = 'tasklist';
const RESULTS = '## Results';

type Args = { readonly liveFile: string; readonly tempDir: string };
type Call = { readonly put: number; readonly batch: number };
type ArmSamples = { readonly put: number[]; readonly batch: number[] };
type Run = { readonly off: ArmSamples; readonly on: ArmSamples; readonly valueBytes: number };
type Bench = {
  readonly writer: Writer;
  readonly meta: Meta;
  readonly clocks: StoreClocks;
  /** Switches the writer's `durableFull` (R30) between the arms. */
  readonly setArm: (arm: { readonly full: boolean }) => void;
  readonly body: string;
  readonly value: string;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (detail: string): Result<never, string> => ({ ok: false, error: detail });

const logLine = (level: string, obj: object, msg: string): void => {
  process.stderr.write(`${JSON.stringify({ level, msg, ...obj })}\n`);
};

const logger = {
  info: (obj: object, msg: string) => {
    logLine('info', obj, msg);
  },
  warn: (obj: object, msg: string) => {
    logLine('warn', obj, msg);
  },
  error: (obj: object, msg: string) => {
    logLine('error', obj, msg);
  },
} as const satisfies StoreLogger;

/** The real clocks (S5 R24's port): monotonic time from `performance`, timers from `node:timers/promises`. */
const realClocks = (): StoreClocks => {
  // eslint-disable-next-line no-restricted-properties -- S9 R39: the measurement times on the monotonic clock
  const monoMs = (): number => performance.now();
  return {
    monoMs,
    yieldMacrotask: async () => nextMacrotask(),
    nowMs: () => Math.round(performance.timeOrigin + monoMs()),
    setTimeout: (fn, ms) => {
      const abort = new AbortController();
      void wait(ms, undefined, { signal: abort.signal }).then(fn, () => undefined);
      return () => {
        abort.abort();
      };
    },
  };
};

// Only the batch op's own refusal would reach the rejected stream: the program fails on it instead.
const noArchive = (): Appender => ({
  append: async () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'archive', cause: 'closed', detail: 'the bench writes no archive line' },
    }),
  halt: () => undefined,
  close: async () => Promise.resolve(),
  counters: () => ({ tornTails: 0 }),
});

const USAGE = 'usage: put-durable-full --data-dir <dir> [--temp-dir <dir>]';

const parseArguments = (argv: readonly string[]): Result<Args, string> => {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { 'data-dir': { type: 'string' }, 'temp-dir': { type: 'string' } },
      strict: true,
    });
    const dataDir = values['data-dir'];
    if (dataDir === undefined) {
      return refused(USAGE);
    }
    const tempDir = values['temp-dir'] ?? tmpdir();
    return { ok: true, value: { liveFile: join(dataDir, 'state-poe2.db'), tempDir } };
  } catch (error) {
    return refused(`${USAGE}: ${messageOf(error)}`);
  }
};

const listProcesses = async (): Promise<string> =>
  new Promise((done, fail) => {
    execFile(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- S9 R39: the game process check is the system tasklist
      TASKLIST,
      ['/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: TASKLIST_TIMEOUT_MS },
      (error, stdout) => {
        if (error === null) {
          done(stdout);
        } else {
          fail(new Error('tasklist failed', { cause: error }));
        }
      },
    );
  });

const gameProcesses = (tasklistCsv: string): readonly string[] =>
  tasklistCsv
    .split(/\r?\n/u)
    .map((line) => FIRST_CSV_FIELD.exec(line)?.[1])
    .filter((name): name is string => name !== undefined && GAME_IMAGE.test(name));

const sameVolume = (a: string, b: string): boolean =>
  parse(resolve(a)).root.toLowerCase() === parse(resolve(b)).root.toLowerCase();

/** R39's setup checks: exit 2 when any fails. */
const preflight = async (argv: readonly string[]): Promise<Result<Args, string>> => {
  const parsed = parseArguments(argv);
  if (!parsed.ok) {
    return parsed;
  }
  const args = parsed.value;
  if (!existsSync(args.liveFile)) {
    return refused(`the live state file is missing: ${args.liveFile}`);
  }
  const games = gameProcesses(await listProcesses());
  if (games.length > 0) {
    return refused(`the game is running (${games.join(', ')}): close it first`);
  }
  if (!sameVolume(args.liveFile, args.tempDir)) {
    return refused(`--temp-dir ${args.tempDir} is not on the live file's volume`);
  }
  return { ok: true, value: args };
};

const fetchBody = (): string => {
  const wrapper = parseJson(
    readFixture(FETCH_FIXTURE),
    z.looseObject({ body: z.string() }),
    'fetch-securable wrapper',
  );
  if (!wrapper.ok) {
    throw new Error('the fetch-securable fixture wrapper does not parse');
  }
  return wrapper.value.body;
};

/** The listing_snapshots ingest op of the 10 fixture rows, a fresh archive ref per call (R27 inserts only absent keys). */
const batchOp = (body: string, n: number): SqlOp => {
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  const queryId = QueryIdSchema.parse(`bench-q-${String(n)}`);
  const record: TradeArchiveRecord = {
    v: 1,
    id: `bench-${String(n)}`,
    ts: 0,
    durationMs: 50,
    game: 'poe2',
    kind: 'fetch',
    identity: 'bench-identity',
    priority: 'click',
    origin: 'bench',
    league: LeagueIdSchema.parse(LEAGUE_NAME),
    queryId,
    parentId: null,
    chunk: null,
    method: 'GET',
    url: 'https://example.invalid/api/trade2/fetch',
    requestHeaders: { accept: 'application/json', 'user-agent': 'bench' },
    requestBody: null,
    status: 200,
    responseHeaders: {},
    body,
    bodyBase64: null,
    bodyBytes,
    outcome: 'ok',
  };
  const ref = { file: 'trade2-fetch/bench.jsonl', offset: n * (bodyBytes + 1), length: bodyBytes };
  const [op] = ingestOp(record, ref);
  if (op === undefined) {
    throw new Error('the fetch-securable answer gave no listing op');
  }
  return op;
};

/** One putDurable after one queued batch op: the put from call to resolve, the batch from the put's resolve to its own. */
const oneCall = async (bench: Bench, n: number): Promise<Call> => {
  const op = batchOp(bench.body, n);
  const start = bench.clocks.monoMs();
  const queued = bench.writer.submit(op);
  await bench.meta.putDurable(KEY, bench.value);
  const putEnd = bench.clocks.monoMs();
  const result = await queued;
  const batchEnd = bench.clocks.monoMs();
  if (!result.ok) {
    throw new Error(`the batch op failed: ${result.error.detail}`);
  }
  return { put: putEnd - start, batch: batchEnd - putEnd };
};

/** R39's arms: false and true alternating, 10 blocks of 100 calls each. */
const runArms = async (bench: Bench): Promise<{ off: ArmSamples; on: ArmSamples }> => {
  const off: ArmSamples = { put: [], batch: [] };
  const on: ArmSamples = { put: [], batch: [] };
  let n = 0;
  for (let block = 0; block < BLOCKS; block += 1) {
    for (const full of ARMS) {
      bench.setArm({ full });
      const samples = full ? on : off;
      for (let i = 0; i < CALLS_PER_BLOCK; i += 1, n += 1) {
        const call = await oneCall(bench, n);
        samples.put.push(call.put);
        samples.batch.push(call.batch);
      }
    }
  }
  return { off, on };
};

const largestMetaValue = (reader: Database.Database): number | null => {
  const bytes: unknown = reader
    .prepare('SELECT max(length(CAST(value AS BLOB))) FROM meta')
    .pluck()
    .get();
  return typeof bytes === 'number' ? bytes : null;
};

/** Opens the copy as the store does (WAL, NORMAL), builds its own writer with the durableFull switch, runs the arms. */
const measureCopy = async (copy: string): Promise<Result<Run, string>> => {
  const db = new Database(copy, { fileMustExist: true });
  const reader = new Database(copy, { readonly: true, fileMustExist: true });
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = OFF');
    db.pragma('trusted_schema = OFF');
    const valueBytes = largestMetaValue(reader);
    if (valueBytes === null) {
      return refused('the copy holds no meta value');
    }
    const clocks = realClocks();
    let full = false;
    const durableFull = (): boolean => full;
    const setArm = (arm: { readonly full: boolean }): void => {
      full = arm.full;
    };
    const writer = createWriter({ db, appender: noArchive(), clocks, logger, durableFull });
    const meta = createMeta({ db, reader, writer, clocks, logger });
    const value = 'x'.repeat(valueBytes);
    const arms = await runArms({ writer, meta, clocks, setArm, body: fetchBody(), value });
    await writer.drain();
    return { ok: true, value: { ...arms, valueBytes } };
  } finally {
    reader.close();
    db.close();
  }
};

const ms = (value: number): string => value.toFixed(2);

const armRow = (name: string, samples: ArmSamples): string =>
  [
    name,
    ms(percentile(samples.put, 50)),
    ms(percentile(samples.put, 99)),
    ms(Math.max(...samples.put)),
    ms(percentile(samples.batch, 50)),
    ms(percentile(samples.batch, 99)),
    ms(Math.max(...samples.batch)),
  ].join(' | ');

const resultLines = (run: Run, answer: 0 | 1, numbers: DurabilityNumbers): readonly string[] => [
  `Run ${new Date(realClocks().nowMs()).toISOString()} (UTC), value ${String(run.valueBytes)} bytes, ${String(run.on.put.length)} calls per arm.`,
  '',
  '| arm | put p50 | put p99 | put max | batch p50 | batch p99 | batch max |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  `| ${armRow('false', run.off)} |`,
  `| ${armRow('true', run.on)} |`,
  '',
  `Rule on the true arm: put p99 ${ms(numbers.putP99)} <= 60, put max ${ms(numbers.putMax)} <= 250, batch p99 ${ms(numbers.batchP99)} <= 50.`,
  answer === 0
    ? 'Answer 0: switch `store.durableFull` on.'
    : 'Answer 1: keep `store.durableFull` off, record these numbers in put-durable-full.prereg.md.',
];

const writeResults = (lines: readonly string[]): void => {
  const path = fileURLToPath(new URL('./put-durable-full.prereg.md', import.meta.url));
  const text = readFileSync(path, 'utf8');
  const at = text.indexOf(RESULTS);
  if (at === -1) {
    throw new Error(`${path} has no ${RESULTS} section`);
  }
  writeFileSync(path, `${text.slice(0, at + RESULTS.length)}\n\n${lines.join('\n')}\n`);
};

/** Snapshot, measure, decide, record. The temp data folder is removed however the run ends. */
const measureAndRecord = async (args: Args): Promise<0 | 1 | 2> => {
  const temp = mkdtempSync(join(args.tempDir, 'ew-bench-'));
  try {
    const copy = join(temp, 'state-poe2.db');
    const signal = new AbortController().signal;
    const snapshot = await snapshotStateFile({ source: args.liveFile, dest: copy, signal, logger });
    if (!snapshot.ok) {
      logger.error({ error: snapshot.error }, 'bench did not run: the snapshot failed');
      return 2;
    }
    const run = await measureCopy(copy);
    if (!run.ok) {
      logger.error({ error: run.error }, 'bench did not run');
      return 2;
    }
    const numbers: DurabilityNumbers = {
      putP99: percentile(run.value.on.put, 99),
      putMax: Math.max(...run.value.on.put),
      batchP99: percentile(run.value.on.batch, 99),
    };
    const answer = decide(numbers);
    const lines = resultLines(run.value, answer, numbers);
    writeResults(lines);
    process.stdout.write(`${lines.join('\n')}\n`);
    return answer;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};

/** Exit 0 = the rule passes, 1 = it fails, 2 = the measurement did not run. */
const main = async (argv: readonly string[]): Promise<0 | 1 | 2> => {
  const checked = await preflight(argv);
  if (!checked.ok) {
    logger.error({ error: checked.error }, 'bench did not run');
    return 2;
  }
  return measureAndRecord(checked.value);
};

// A throw anywhere (a failed snapshot open, a refused write) means the measurement did not run: exit 2.
const notRun = (error: unknown): void => {
  logger.error({ error: messageOf(error) }, 'bench did not run');
  process.exitCode = 2;
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, notRun);
}
