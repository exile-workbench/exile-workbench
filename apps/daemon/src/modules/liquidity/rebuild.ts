// S13 R16, R17, R19, S30 R5: `daemon --rebuild liquidity [--game poe1]`, one game's file. daemon.lock and the registry's folders through openDaemonStore,
// no route, no job, no tail repair; the one rebuild op; one JSON report line on stdout, logs on stderr.
import type { Game, Result } from '@exile-workbench/contracts';
import type {
  ArchiveReadError,
  LearnFailure,
  RebuildReport,
  StoreLogger,
} from '@exile-workbench/store';
import type { Clock } from '../../adapters/clock.ts';
import type { DaemonModule } from '../../define-module.ts';
import { createStoreLog, openDaemonStore } from '../../start/store.ts';
import { parseRun, STORE_LEARNER } from './parse-run.ts';

type RebuildIo = {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

export type LiquidityRebuildOptions = {
  readonly dataDir: string;
  /** S30 R5: the game whose state file is rebuilt. Absent = `poe2`. */
  readonly game?: Game;
  readonly clock: Clock;
  readonly modules: readonly DaemonModule[];
  readonly io: RebuildIo;
};

type Exit = 0 | 1 | 2;

/** What the command saw: the store did not open, or the rebuild's answer. */
export type RebuildOutcome =
  | { readonly kind: 'not-opened'; readonly reason: string }
  | {
      readonly kind: 'rebuilt';
      readonly result: Result<RebuildReport, LearnFailure | ArchiveReadError>;
    };

/**
 * R16 and the spec's failure matrix: 0 committed with no bad seed line, 1 committed over bad seed lines or failed
 * retryably (disk full), 2 did not run (the lock, any open failure, an op refusal, an archive read error).
 */
/** A failed rebuild: a retryable store failure exits 1, every other failure did not run. */
const failureExit = (error: object): Exit => ('kind' in error && error.kind === 'retry' ? 1 : 2);

export const rebuildExitOf = (outcome: RebuildOutcome): Exit => {
  if (outcome.kind === 'not-opened') {
    return 2;
  }
  const { result } = outcome;
  if (result.ok) {
    return result.value.badLines + result.value.nullRows > 0 ? 1 : 0;
  }
  return failureExit(result.error);
};

const stderrLogger = (io: RebuildIo): StoreLogger => {
  const line =
    (level: keyof StoreLogger) =>
    (obj: object, msg: string): void => {
      io.stderr(`${JSON.stringify({ level, msg, ...obj })}\n`);
    };
  return { info: line('info'), warn: line('warn'), error: line('error') };
};

/** PoE1's line names its game, PoE2's stays as S13 wrote it (S26 R8's form, CR19). */
const reportOf = (outcome: RebuildOutcome, exit: Exit, game: Game | undefined): object => {
  const head = game === 'poe1' ? { mode: 'liquidity', game } : { mode: 'liquidity' };
  if (outcome.kind === 'not-opened') {
    return { ...head, exit, reason: outcome.reason };
  }
  return outcome.result.ok
    ? { ...head, exit, ...outcome.result.value, reason: null }
    : { ...head, exit, error: outcome.result.error, reason: 'rebuild failed' };
};

/** `daemon --rebuild liquidity [--game poe1|poe2] --data-dir <dir>`, with the daemon stopped (S11 runs it after its export). */
export const runLiquidityRebuild = async (opts: LiquidityRebuildOptions): Promise<Exit> => {
  const log = createStoreLog();
  log.attach(stderrLogger(opts.io));
  const opened = await openDaemonStore({
    dataDir: opts.dataDir,
    ...(opts.game === undefined ? {} : { game: opts.game }),
    clock: opts.clock,
    modules: opts.modules,
    log,
    tailRepair: false,
  });
  let outcome: RebuildOutcome;
  if (opened.ok) {
    try {
      outcome = {
        kind: 'rebuilt',
        result: await opened.value.liquidity.rebuild({ learner: STORE_LEARNER, parseRun }),
      };
    } finally {
      await opened.value.close();
    }
  } else {
    outcome = { kind: 'not-opened', reason: `${opened.error.reason}: ${opened.error.detail}` };
  }
  const exit = rebuildExitOf(outcome);
  opts.io.stdout(`${JSON.stringify(reportOf(outcome, exit, opts.game))}\n`);
  return exit;
};
