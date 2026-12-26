// seedGrowth (S5 data growth table, AC48): the newest day of play written through the production ops and the batch runner, never hand-set
// rows, and the days before it as copies of it: 30 days through the ops took 7 s, all of it deriving the same answer again.
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import {
  itemHash,
  LeagueIdSchema,
  parseJson,
  QueryIdSchema,
  type LeagueId,
  type QueryId,
} from '@exile-workbench/contracts';
import type { Appender } from '../src/archive/appender.ts';
import type { TradeArchiveRecord } from '../src/archive/types.ts';
import type { StoreClocks, StoreLogger } from '../src/deps.ts';
import { createMeta } from '../src/meta/meta.ts';
import { insertAskOp, type AskRecord } from '../src/pricing/queries.ts';
import { ingestOp } from '../src/trade/ingest.ts';
import { createBatchRunner, type BatchRunner } from '../src/writer/batch-runner.ts';
import type { SqlOp } from '../src/writer/ops.ts';
import type { WriteResult } from '../src/writer/writer.ts';

const DAY_MS = 86_400_000;
// The growth table: 300 asks a day, 20 listings per ask (2 fetches of the 10-listing recorded answer) = 6000 rows.
const ASKS_PER_DAY = 300;
const FETCHES_PER_ASK = 2;
// R6: a batch takes at most 500 ops.
const BATCH_MAX = 500;
// meta: constant, under 1 MB.
const META_KEYS = 20;
const META_VALUE_BYTES = 40_000;
// The S5 data item text is ~1 KB.
const ITEM_TEXT_BYTES = 1024;
const LEAGUE_NAME = 'Rise of the Abyssal';
const RUN_FIXTURE = 'packages/contracts/fixtures/price/run-ring.json';
const FETCH_FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
// S12a R30: every seeded run row carries one rules version and one own-accounts key.
const SEED_RULES_V = 1;
const SEED_OWN_KEY = 'seed-own-key';

export type GrowthSeed = {
  readonly asks: number;
  readonly listingRows: number;
  /** Keys of the newest seeded ask, for the read queries a test runs. */
  readonly league: LeagueId;
  readonly rung0Hash: string;
  readonly rulesV: number;
  readonly ownKey: string;
  readonly queryIds: readonly QueryId[];
  readonly askRowId: number;
  readonly metaKey: string;
};

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

// A seed op never reaches the rejected stream: a refusal fails the seed instead.
const noArchive = (): Appender => ({
  append: async () =>
    Promise.resolve({
      ok: false,
      error: { kind: 'archive', cause: 'closed', detail: 'seedGrowth writes no archive line' },
    }),
  halt: () => undefined,
  close: async () => Promise.resolve(),
  counters: () => ({ tornTails: 0 }),
});

const fetchBody = (): string => {
  const wrapper = parseJson(
    readFixture(FETCH_FIXTURE),
    z.looseObject({ body: z.string() }),
    'fetch-securable wrapper',
  );
  if (!wrapper.ok) {
    throw new Error('seedGrowth: the fetch fixture wrapper does not parse');
  }
  return wrapper.value.body;
};

const dayFile = (ts: number): string =>
  `trade2-fetch/${new Date(ts).toISOString().slice(0, 10)}.jsonl`;

/** One ask of the model: its league, time and running number. */
type Slot = { readonly league: LeagueId; readonly ts: number; readonly n: number };

const fetchRecord = ({ league, ts }: Slot, queryId: QueryId, body: string): TradeArchiveRecord => ({
  v: 1,
  id: `seed-${queryId}`,
  ts,
  durationMs: 50,
  game: 'poe2',
  kind: 'fetch',
  identity: 'seed-identity',
  priority: 'click',
  origin: 'seed',
  league,
  queryId,
  parentId: null,
  chunk: null,
  method: 'GET',
  url: 'https://example.invalid/api/trade2/fetch',
  requestHeaders: { accept: 'application/json', 'user-agent': 'seed' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body,
  bodyBase64: null,
  bodyBytes: Buffer.byteLength(body, 'utf8'),
  outcome: 'ok',
});

const askRecord = ({ league, ts, n }: Slot, answer: string): AskRecord => {
  const itemText = `Rarity: Rare\nSeed Ring ${String(n)}\n`.padEnd(ITEM_TEXT_BYTES, 'x');
  return {
    kind: 'run',
    ts,
    runId: `seed-run-${String(n)}`,
    replayOf: null,
    league,
    origin: 'seed',
    itemHash: itemHash(itemText),
    itemText,
    rung0Hash: `seed-rung0-${String(n)}`,
    category: 'ring',
    status: 'ok',
    answer,
    answerV: 1,
    refusal: null,
    searches: FETCHES_PER_ASK,
    fetches: FETCHES_PER_ASK,
    rulesV: SEED_RULES_V,
    ownKey: SEED_OWN_KEY,
  };
};

/** Commits `ops` in batches of up to 500. Any refusal or retryable error fails the seed. */
const commit = async (runner: BatchRunner, ops: readonly SqlOp[]): Promise<void> => {
  for (let at = 0; at < ops.length; at += BATCH_MAX) {
    const outcome = await runner.run(ops.slice(at, at + BATCH_MAX));
    if (outcome.retryable !== null || outcome.rejected.length > 0) {
      const why = outcome.retryable?.detail ?? outcome.rejected[0]?.error.message ?? '';
      throw new Error(`seedGrowth: a batch did not commit: ${why}`);
    }
  }
};

const lastRunId = (db: Database.Database): number => {
  const id: unknown = db
    .prepare("SELECT max(id) FROM price_checks WHERE kind = 'run'")
    .pluck()
    .get();
  if (typeof id !== 'number') {
    throw new Error('seedGrowth: no price_checks row');
  }
  return id;
};

const seedMeta = async (
  db: Database.Database,
  runner: BatchRunner,
  clocks: StoreClocks,
): Promise<string> => {
  const submitDurable = async (op: SqlOp): Promise<WriteResult> => {
    await commit(runner, [op]);
    return { ok: true, value: undefined };
  };
  const meta = createMeta({
    db,
    reader: db,
    writer: { submit: submitDurable, submitDurable },
    clocks,
    logger: silent,
  });
  for (let i = 0; i < META_KEYS; i += 1) {
    await meta.putDurable(`bank_snapshot:seed-${String(i)}`, 'm'.repeat(META_VALUE_BYTES));
  }
  return `bank_snapshot:seed-${String(META_KEYS - 1)}`;
};

const ColumnsSchema = z.array(z.object({ name: z.string() }));

/** Copies every row of `table` to each of the `days` days before it, `keys` made that day's own. Answers the count of new rows. */
const copyToEarlierDays = (
  db: Database.Database,
  { table, keys }: { readonly table: string; readonly keys: readonly string[] },
  days: number,
): number => {
  const names = ColumnsSchema.parse(db.pragma(`table_info(${table})`))
    .map(({ name }) => name)
    .filter((name) => name !== 'id');
  const values = names.map((name) => {
    if (name === 'ts') {
      return `ts - day.n * ${String(DAY_MS)}`;
    }
    return keys.includes(name) ? `${name} || '-day-' || day.n` : name;
  });
  // From a copy: a read of the table it writes would hold all the new rows, 300 MB of them, aside first.
  db.exec(`CREATE TEMP TABLE newest_day AS SELECT * FROM ${table}`);
  try {
    return db
      .prepare(
        `WITH RECURSIVE day(n) AS (SELECT 1 WHERE ? > 0 UNION ALL SELECT n + 1 FROM day WHERE n < ?)
         INSERT INTO ${table} (${names.join(', ')}) SELECT ${values.join(', ')} FROM day CROSS JOIN newest_day`,
      )
      .run(days, days).changes;
  } finally {
    db.exec('DROP TABLE newest_day');
  }
};

/** Writes `days` days of the growth model ending at `clocks.nowMs()` into `db`, a migrated writer connection. */
export const seedGrowth = async (
  db: Database.Database,
  days: number,
  clocks: StoreClocks,
): Promise<GrowthSeed> => {
  const runner = createBatchRunner({ db, appender: noArchive(), clocks, logger: silent });
  const league = LeagueIdSchema.parse(LEAGUE_NAME);
  const answer = readFixture(RUN_FIXTURE);
  const body = fetchBody();
  const bodyLength = Buffer.byteLength(body, 'utf8');
  const nowMs = clocks.nowMs();
  let listingRows = 0;
  let queryIds: QueryId[] = [];
  const ops: SqlOp[] = [];
  let offset = 0;
  for (let n = 0; n < ASKS_PER_DAY; n += 1) {
    const ts = nowMs - DAY_MS + Math.floor((n * DAY_MS) / ASKS_PER_DAY);
    const slot: Slot = { league, ts, n };
    ops.push(insertAskOp(askRecord(slot, answer)));
    queryIds = [];
    for (let k = 0; k < FETCHES_PER_ASK; k += 1) {
      const queryId = QueryIdSchema.parse(`seed-q-${String(n)}-${String(k)}`);
      queryIds.push(queryId);
      const ref = { file: dayFile(ts), offset, length: bodyLength };
      offset += bodyLength + 1;
      const [op] = ingestOp(fetchRecord(slot, queryId, body), ref);
      if (op === undefined) {
        throw new Error('seedGrowth: the recorded fetch answer gave no listing op');
      }
      ops.push(op);
      listingRows += Number(op.row['rows']);
    }
  }
  await commit(runner, ops);
  const askRowId = lastRunId(db);
  const asks =
    ASKS_PER_DAY +
    copyToEarlierDays(
      db,
      { table: 'price_checks', keys: ['run_id', 'rung0_hash', 'item_hash'] },
      days - 1,
    );
  listingRows += copyToEarlierDays(
    db,
    { table: 'listing_snapshots', keys: ['query_id'] },
    days - 1,
  );
  const metaKey = await seedMeta(db, runner, clocks);
  return {
    asks,
    listingRows,
    league,
    rung0Hash: `seed-rung0-${String(ASKS_PER_DAY - 1)}`,
    rulesV: SEED_RULES_V,
    ownKey: SEED_OWN_KEY,
    queryIds,
    askRowId,
    metaKey,
  };
};
