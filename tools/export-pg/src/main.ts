// S11 export-pg: the composition root. Parses the flags, opens the old database of the game `--game` names (S36 R1, absent = PoE2) read-only in one snapshot, then prints the census, or exports into the stopped daemon's data folder and verifies (R1, R10, R21, R24, R25).
// lift-verified 2026-11-01 no-restricted-imports fires on node:fs/promises without it
// eslint-disable-next-line no-restricted-imports -- the CLI's one disk edge: it reads the password file
import { readFile } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- R23: one macrotask yield after each page
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { GameSchema, type Game, type Result } from '@exile-workbench/contracts';
import {
  openStore,
  REQUIRED_MIGRATIONS,
  type Store,
  type StoreClocks,
  type StoreLogger,
} from '@exile-workbench/store';
import { storeMigrationFolder } from '@exile-workbench/store/codegen';
import { runCensus } from './census.ts';
import { createNodeImageFs, type ImageFs } from './images/png.ts';
import { checkCatalog, type PlannedTable } from './map/catalog.ts';
import { targetFor } from './map/tables.ts';
import type { JsonValue } from './map/encode.ts';
import { createPacer, lowerPriority } from './pace.ts';
import { createPgClientFactory, openPgPort } from './pg/client.ts';
import { checkSource, databaseNameRefusal } from './pg/guard.ts';
import { PgRefused, type PgPort, type PgRefusal } from './pg/port.ts';
import { exportTables, type ExportResult } from './run/export.ts';
import { tablesOf } from './report-tables.ts';
import { appendRunRecord, readImageChecks } from './verify/image-checks.ts';
import { verdictOf, verifyAll, type VerifyResult } from './verify/verify.ts';

type ExitCode = 0 | 1 | 2;

type Migration = (typeof REQUIRED_MIGRATIONS)[number];

type PgOptions = Parameters<typeof createPgClientFactory>[0];

export type MainDeps = {
  readonly openStore: typeof openStore;
  readonly openPg: (opts: PgOptions) => Promise<Result<PgPort, PgRefusal>>;
  readonly readFile: (path: string) => Promise<string>;
  readonly imageFs: ImageFs;
  readonly clocks: StoreClocks;
  readonly setPriority: (priority: number) => void;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
};

/** R23: the byte rate of archive lines and image reads and writes. */
const BYTES_PER_SECOND = 8_388_608;
const USAGE =
  'usage: export-pg [--game poe1|poe2] --data-dir <dir> --pg-password-file <file> [--census] [--verify-only] [--deep] [--pg-host h] [--pg-port n] [--pg-user u] [--pg-database d]\n';
const START_DAEMON = 'start the daemon once at this build, stop it, run again';

/** S36 R1, R2: each game's old database, PoE1's the name PoE2's is built from. */
const DEFAULT_DATABASE: Readonly<Record<Game, string>> = Object.freeze({
  poe1: 'apt_archive',
  poe2: 'apt_archive_poe2',
});

/** S36 R4 (S29 R16): the stash scripts a PoE1 run needs beside REQUIRED_MIGRATIONS, which stays S11's list. */
const STASH_MIGRATIONS: readonly Migration[] = Object.freeze([
  { module: 'stash', file: '0001-stash-tabs.sql' },
  { module: 'stash', file: '0002-stash-snapshots.sql' },
  { module: 'stash', file: '0003-stash-snapshot-items.sql' },
  { module: 'stash', file: '0004-stash-item-prunes.sql' },
  { module: 'stash', file: '0005-stash-snapshot-counts.sql' },
]);

const requiredMigrations = (game: Game): readonly Migration[] =>
  game === 'poe1' ? [...REQUIRED_MIGRATIONS, ...STASH_MIGRATIONS] : REQUIRED_MIGRATIONS;

/** S36 R12: what to run after a clean export, S11's command for PoE2. */
const nextOf = (args: Args): string =>
  args.game === 'poe2'
    ? `daemon --rebuild liquidity --data-dir ${args.dataDir}`
    : `daemon --rebuild liquidity --game ${args.game} --data-dir ${args.dataDir}`;

type Args = {
  readonly game: Game;
  readonly dataDir: string;
  readonly passwordFile: string;
  readonly census: boolean;
  readonly verifyOnly: boolean;
  /** D-S11-17: every named image read again, the recorded checks ignored. */
  readonly deep: boolean;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
};

const optionsOf = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    options: {
      game: { type: 'string', multiple: true },
      'data-dir': { type: 'string' },
      'pg-password-file': { type: 'string' },
      census: { type: 'boolean', default: false },
      'verify-only': { type: 'boolean', default: false },
      deep: { type: 'boolean', default: false },
      'pg-host': { type: 'string', default: '127.0.0.1' },
      'pg-port': { type: 'string', default: '17850' },
      'pg-user': { type: 'string', default: 'apt' },
      'pg-database': { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  }).values;

type Parsed =
  { readonly ok: true; readonly args: Args } | { readonly ok: false; readonly message: string };

const refusedArgs = (message: string): Parsed => ({ ok: false, message });

/** S36 R1: absent is poe2, a value is given once and is one of the two games. */
const gameOf = (given: readonly string[] | undefined): Game | null => {
  if (given === undefined) {
    return 'poe2';
  }
  const game = given.length === 1 ? GameSchema.safeParse(given[0]) : null;
  return game?.success === true ? game.data : null;
};

const parse = (argv: readonly string[]): Parsed => {
  let values: ReturnType<typeof optionsOf>;
  try {
    values = optionsOf(argv);
  } catch (error) {
    return refusedArgs(error instanceof Error ? error.message : String(error));
  }
  const game = gameOf(values.game);
  if (game === null) {
    return refusedArgs(
      `--game takes one of poe1|poe2, once, not ${JSON.stringify(values.game ?? [])}`,
    );
  }
  const dataDir = values['data-dir'];
  const passwordFile = values['pg-password-file'];
  if (dataDir === undefined || passwordFile === undefined) {
    return { ok: false, message: '--data-dir and --pg-password-file are required' };
  }
  const port = Number(values['pg-port']);
  if (!Number.isInteger(port) || port <= 0) {
    return { ok: false, message: `--pg-port takes a port number, not ${values['pg-port']}` };
  }
  return {
    ok: true,
    args: {
      game,
      dataDir,
      passwordFile,
      census: values.census,
      verifyOnly: values['verify-only'],
      deep: values.deep,
      host: values['pg-host'],
      port,
      user: values['pg-user'],
      database: values['pg-database'] ?? DEFAULT_DATABASE[game],
    },
  };
};

const jsonLogger = (write: (text: string) => void): StoreLogger => {
  const line =
    (level: string) =>
    (obj: object, msg: string): void => {
      write(`${JSON.stringify({ level, msg, ...obj })}\n`);
    };
  return { info: line('info'), warn: line('warn'), error: line('error') };
};

/** R1: the first line of the file, without its line end. */
const unreadable = (error: unknown): Result<never, string> => ({
  ok: false,
  error: error instanceof Error && 'code' in error ? String(error.code) : 'unreadable',
});

const passwordOf = async (deps: MainDeps, file: string): Promise<Result<string, string>> => {
  try {
    return { ok: true, value: (await deps.readFile(file)).split(/\r?\n/u)[0] ?? '' };
  } catch (error) {
    // Only the error's code is kept: its message may quote the file.
    return unreadable(error);
  }
};

/** R10: every file R10 names applied (plus the stash scripts for PoE1, S36 R4), else the daemon has not run at this build. */
const migrationsReady = (store: Store, game: Game): boolean => {
  const applied = store.exportPg.appliedMigrations();
  return (
    applied.ok &&
    requiredMigrations(game).every((need) =>
      applied.value.some((have) => have.module === need.module && have.file === need.file),
    )
  );
};

/** R21's report line, its members in S11's order; a PoE1 line names its game (S36 R11), a PoE2 line stays S11's. */
const reportLine = (r: {
  readonly args: Args;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly exit: ExitCode;
  readonly exported: ExportResult | null;
  readonly verified: VerifyResult;
  readonly census: JsonValue;
}): string =>
  JSON.stringify({
    v: 1,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    database: r.args.database,
    ...(r.args.game === 'poe1' ? { game: r.args.game } : {}),
    exit: r.exit,
    tables: tablesOf(r.exported, r.verified),
    targets: r.verified.targets,
    images: r.exported?.images ?? {
      referenced: r.verified.images.checked,
      written: 0,
      failed: 0,
    },
    imageFailures: r.verified.images.failed,
    imagesVerified: { trusted: r.verified.images.trusted, hashed: r.verified.images.hashed },
    refused: r.exported?.refused ?? null,
    census: r.census,
    next: r.exit === 0 ? nextOf(r.args) : null,
  });

type Run = {
  readonly args: Args;
  readonly deps: MainDeps;
  readonly pg: PgPort;
  readonly plan: readonly PlannedTable[];
  readonly store: Store;
  /** The report line, printed by the caller after the store closed. */
  readonly report: string[];
};

/** R21: the census inside the snapshot, the export (none under --verify-only), the verification and the report. */
const exportAndVerify = async (run: Run): Promise<ExitCode> => {
  const { args, deps, pg, plan, store } = run;
  const census = await runCensus(pg, args.game);
  const startedAt = deps.clocks.nowMs();
  const pacer = createPacer({ clocks: deps.clocks, bytesPerSecond: BYTES_PER_SECOND });
  const images = { fs: deps.imageFs, dir: join(args.dataDir, 'vision', args.game) };
  const signal = new AbortController().signal;
  const { yieldMacrotask } = deps.clocks;
  const exported = args.verifyOnly
    ? null
    : await exportTables({
        pg,
        store: store.exportPg,
        plan,
        game: args.game,
        images,
        pacer,
        clocks: { nowMs: () => deps.clocks.nowMs() },
        yieldMacrotask,
        signal,
        ...(args.game === 'poe1'
          ? { poe1: { startedAt, heldSnapshots: () => store.stash.heldSnapshots() } }
          : {}),
      });
  if (exported !== null && exported.stopped !== null) {
    deps.stderr(`export stopped: ${exported.stopped}: ${exported.detail ?? ''}\n`);
    return 2;
  }
  const verified = await verifyAll({
    pg,
    store: store.exportPg,
    plan,
    images,
    pacer,
    yieldMacrotask,
    addedStamps: exported?.stamps ?? [],
    game: args.game,
    imageChecks: { known: await readImageChecks(store.exportPg), deep: args.deep },
  });
  const exit: ExitCode =
    (exported !== null && exported.refused !== null) || verdictOf(verified) === 1 ? 1 : 0;
  const line = reportLine({
    args,
    startedAt,
    endedAt: deps.clocks.nowMs(),
    exit,
    exported,
    verified,
    census,
  });
  run.report.push(line);
  // R24: --verify-only writes nothing, its report goes to stdout only.
  if (!args.verifyOnly) {
    const refused = await appendRunRecord(store.exportPg, { verified, line, signal });
    if (refused !== null) {
      deps.stderr(`${refused}\n`);
      return 2;
    }
  }
  return exit;
};

/** After the source guard and the catalog: the census alone, or the store opened under daemon.lock and the run. */
const withPg = async (args: Args, deps: MainDeps, pg: PgPort): Promise<ExitCode> => {
  const wrong = await checkSource(args.game, pg.select);
  if (wrong !== null) {
    deps.stderr(`${wrong.code}: ${wrong.detail}\n`);
    return 2;
  }
  const checked = checkCatalog(await pg.catalog());
  if (!checked.ok) {
    deps.stderr(`${checked.reason}\n`);
    return 2;
  }
  if (args.census) {
    deps.stdout(`${JSON.stringify(await runCensus(pg, args.game))}\n`);
    return 0;
  }
  const opened = await deps.openStore({
    dataDir: args.dataDir,
    game: args.game,
    migrations: [storeMigrationFolder],
    clocks: deps.clocks,
    logger: jsonLogger(deps.stderr),
    settingsSchemas: {},
    tailRepair: false,
  });
  if (!opened.ok) {
    deps.stderr(`${opened.error.code}: ${opened.error.detail}\n`);
    return 2;
  }
  const store = opened.value;
  const report: string[] = [];
  let exit: ExitCode = 2;
  try {
    if (migrationsReady(store, args.game)) {
      const plan = checked.plan.map((t) => ({ ...t, target: targetFor(t, args.game) }));
      exit = await exportAndVerify({ args, deps, pg, plan, store, report });
    } else {
      deps.stderr(`${START_DAEMON}\n`);
    }
  } finally {
    await store.close();
  }
  // The report goes out once the store closed: a close that throws ends the run exit 2 with no report of exit 0.
  for (const line of report) {
    deps.stdout(`${line}\n`);
  }
  return exit;
};

const runMain = async (argv: readonly string[], deps: MainDeps): Promise<ExitCode> => {
  const parsed = parse(argv);
  if (!parsed.ok) {
    deps.stderr(`${parsed.message}\n${USAGE}`);
    return 2;
  }
  const args = parsed.args;
  const misnamed = databaseNameRefusal(args.game, args.database);
  if (misnamed !== null) {
    deps.stderr(`${misnamed}\n`);
    return 2;
  }
  const password = await passwordOf(deps, args.passwordFile);
  if (!password.ok) {
    deps.stderr(`cannot read the password file ${args.passwordFile}: ${password.error}\n`);
    return 2;
  }
  lowerPriority(deps.setPriority);
  const opened = await deps.openPg({
    host: args.host,
    port: args.port,
    user: args.user,
    database: args.database,
    password: password.value,
  });
  if (!opened.ok) {
    deps.stderr(`${opened.error.code}: ${opened.error.detail}\n`);
    return 2;
  }
  const pg = opened.value;
  try {
    return await withPg(args, deps, pg);
  } finally {
    await pg.close();
  }
};

/** A PG refusal by its code; any other throw (a bug, V8's string limit) did not finish: never exit 1 without a report. */
const thrown = (deps: MainDeps, error: unknown): ExitCode => {
  const reason =
    error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
  deps.stderr(
    error instanceof PgRefused
      ? `${error.refusal.code}: ${error.refusal.detail}\n`
      : `export-pg did not finish: ${reason}\n`,
  );
  return 2;
};

/** 0 every table, target and image ok, 1 one differs or an op was refused, 2 the run did not run or did not finish (R21). */
export const main = async (argv: readonly string[], deps: MainDeps): Promise<ExitCode> => {
  try {
    return await runMain(argv, deps);
  } catch (error) {
    return thrown(deps, error);
  }
};

const cliClocks = (): StoreClocks => ({
  // eslint-disable-next-line no-restricted-properties -- the CLI's one wall clock (R25)
  nowMs: () => Date.now(),
  // eslint-disable-next-line no-restricted-properties -- the CLI's one monotonic clock (R25)
  monoMs: () => performance.now(),
  yieldMacrotask: async () => nextMacrotask(),
  setTimeout: (fn, ms) => {
    // eslint-disable-next-line no-restricted-globals -- the CLI's one timer, behind the clocks (R25)
    const t = setTimeout(fn, ms);
    return () => {
      clearTimeout(t);
    };
  },
});

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  const clocks = cliClocks();
  process.exitCode = await main(process.argv.slice(2), {
    openStore,
    openPg: async (opts) =>
      openPgPort({ client: createPgClientFactory(opts), clocks, connectTimeoutMs: 10_000 }),
    readFile: async (path) => readFile(path, 'utf8'),
    imageFs: createNodeImageFs(),
    clocks,
    setPriority: (priority) => {
      setPriority(priority);
    },
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
  });
}
