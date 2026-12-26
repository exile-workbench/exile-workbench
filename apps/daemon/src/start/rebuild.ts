// The daemon's rebuild command (S9 R26, R28): verify read-only beside a running daemon, repair under daemon.lock with no route and no job, one JSON report line on stdout, logs on stderr.
import type { Game } from '@exile-workbench/contracts';
import {
  verifyFromArchive,
  type DerivedRow,
  type Deriver,
  type RepairReport,
  type Store,
  type StoreClocks,
  type StoreLogger,
} from '@exile-workbench/store';
import { nextMacrotask, type Clock } from '../adapters/clock.ts';
import type { DaemonModule } from '../define-module.ts';
import { createStoreLog, openDaemonStore } from './store.ts';

/** Where the command writes: each call is one whole line, its `\n` included. */
type RebuildIo = {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

/** What the builds rebuild needs of an opened store: openDaemonStore meets it. */
type BuildsOpen = (
  opts: Parameters<typeof openDaemonStore>[0],
) => Promise<
  | { readonly ok: true; readonly value: Pick<Store, 'builds' | 'close'> }
  | { readonly ok: false; readonly error: { readonly reason: string; readonly detail: string } }
>;

export type RebuildOptions = {
  readonly mode: 'verify' | 'repair' | 'builds';
  /** The state file and archive folder, alone. Absent = `poe2` (S26 R8). */
  readonly game?: Game;
  /** `YYYY-MM-DD`, `null` = every day file. */
  readonly from: string | null;
  readonly dataDir: string;
  readonly modules: readonly DaemonModule[];
  readonly clock: Clock;
  readonly io: RebuildIo;
  /** Handed to openStore's `derivers` (AC51's test deriver). Default: the store's DERIVERS. */
  readonly derivers?: readonly Deriver<DerivedRow>[];
  /** S35 R12's store opening (daemon.lock, the registry's folders). Default: openDaemonStore; a test hands a stand-in. */
  readonly open?: BuildsOpen;
};

type Exit = 0 | 1 | 2;

/** Every log line a JSON object on stderr, so stdout carries the report alone. */
const stderrLogger = (io: RebuildIo): StoreLogger => {
  const line =
    (level: keyof StoreLogger) =>
    (obj: object, msg: string): void => {
      io.stderr(`${JSON.stringify({ level, msg, ...obj })}\n`);
    };
  return { info: line('info'), warn: line('warn'), error: line('error') };
};

/** PoE1's line names its game, PoE2's stays as S9 wrote it (S26 R8, CR19). */
const report = (opts: RebuildOptions, value: object): void => {
  const { mode, game, io } = opts;
  const head = game === 'poe1' ? { mode, game } : { mode };
  io.stdout(`${JSON.stringify({ ...head, ...value })}\n`);
};

const gameOf = ({ game }: RebuildOptions): { readonly game?: Game } =>
  game === undefined ? {} : { game };

/** R26: exit 0 no file differs, 1 a closed file differs or has no source, 2 did not run. */
const runVerify = async (opts: RebuildOptions): Promise<Exit> => {
  const clocks: StoreClocks = {
    nowMs: opts.clock.nowMs,
    monoMs: opts.clock.monoMs,
    yieldMacrotask: nextMacrotask,
    setTimeout: (fn, ms) => opts.clock.setTimer(ms, fn),
  };
  const verified = await verifyFromArchive({
    dataDir: opts.dataDir,
    ...gameOf(opts),
    from: opts.from,
    clocks,
    logger: stderrLogger(opts.io),
    yieldMacrotask: nextMacrotask,
  });
  report(opts, verified);
  return verified.exit;
};

/** R28: an unfinished run is 2 (it did not run to the end), a refused op 1, else 0. */
const repairExit = (repaired: RepairReport): Exit => {
  if (repaired.incomplete !== null) {
    return 2;
  }
  return repaired.refused.length > 0 ? 1 : 0;
};

/** R28: daemon.lock and the registry's folders through openDaemonStore, no tail repair, the store closed in every case. */
const runRepair = async (opts: RebuildOptions): Promise<Exit> => {
  const log = createStoreLog();
  log.attach(stderrLogger(opts.io));
  const opened = await openDaemonStore({
    dataDir: opts.dataDir,
    ...gameOf(opts),
    clock: opts.clock,
    modules: opts.modules,
    log,
    // The repair must never race its own tail repair over the same files.
    tailRepair: false,
    ...(opts.derivers === undefined ? {} : { derivers: opts.derivers }),
  });
  if (!opened.ok) {
    const reason = `${opened.error.reason}: ${opened.error.detail}`;
    report(opts, { exit: 2, files: [], refused: [], incomplete: null, reason });
    return 2;
  }
  let repaired: RepairReport;
  try {
    // The repair answers its failures as `incomplete`, never a throw (store rebuild/repair.ts).
    repaired = await opened.value.rebuild.repair(opts.from);
  } finally {
    await opened.value.close();
  }
  const exit = repairExit(repaired);
  report(opts, { exit, ...repaired, reason: null });
  return exit;
};

/** S35 R12: 0 every line mapped, 1 a line it could not map (skipped), 2 did not run (the lock, an open, read or write failure). */
const buildsExitOf = (rebuilt: Awaited<ReturnType<Store['builds']['rebuild']>>): Exit => {
  if (!rebuilt.ok) {
    return 2;
  }
  return rebuilt.value.skipped > 0 ? 1 : 0;
};

/** S35 R12: daemon.lock and the registry's folders, no tail repair, the one rebuild, one report line naming the game. */
const runBuilds = async (opts: RebuildOptions): Promise<Exit> => {
  const game = opts.game ?? 'poe2';
  const log = createStoreLog();
  log.attach(stderrLogger(opts.io));
  const opened = await (opts.open ?? openDaemonStore)({
    dataDir: opts.dataDir,
    game,
    clock: opts.clock,
    modules: opts.modules,
    log,
    tailRepair: false,
  });
  const line = (value: object): void => {
    opts.io.stdout(`${JSON.stringify({ mode: 'builds', game, ...value })}\n`);
  };
  if (!opened.ok) {
    line({ exit: 2, reason: `${opened.error.reason}: ${opened.error.detail}` });
    return 2;
  }
  let rebuilt: Awaited<ReturnType<Store['builds']['rebuild']>>;
  try {
    rebuilt = await opened.value.builds.rebuild();
  } finally {
    await opened.value.close();
  }
  const exit = buildsExitOf(rebuilt);
  line(
    rebuilt.ok
      ? { exit, ...rebuilt.value, reason: null }
      : { exit, reason: `${rebuilt.error.code}: ${rebuilt.error.detail}` },
  );
  return exit;
};

const RUNS = { verify: runVerify, repair: runRepair, builds: runBuilds } as const;

/** `daemon --rebuild verify|repair|builds [--game poe1|poe2] [--from YYYY-MM-DD]` once its flags are parsed (Task 24 routes to it). */
export const runRebuild = async (opts: RebuildOptions): Promise<Exit> => RUNS[opts.mode](opts);
