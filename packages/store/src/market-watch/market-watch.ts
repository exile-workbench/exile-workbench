// The market-watch store (S12b R2, R7, R14): one facade over the queue view, the deferral write and the pass tail,
// the Store's `marketWatch` member. The tail runs inside the price module's op, so a pass commits as one transaction.
import type Database from 'better-sqlite3';
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { Writer } from '../writer/writer.ts';
import { deferOp, resetOp } from './deferrals.ts';
import { queueView, type QueueView } from './reads.ts';
import { runRowStep, type CheckStep, type RunDraft } from './runs.ts';
import { vanishStep, type VanishDraft } from './vanishes.ts';

export type MarketWatchStoreDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** The main-thread read connection (S5 R25). */
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** S5 R25: times each read. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

/** The rows one pass appends after its price_checks row (R12, R13), and the listing's deferral reset (R7). */
export type PassDraft = {
  readonly run: RunDraft;
  readonly vanish: {
    readonly drafts: readonly VanishDraft[];
    readonly modVector: string;
    readonly priorCheckId: number;
  } | null;
};

/** The pass tail the price module's `recordMarketWatchRun` runs with its row id, inside its one op (D-S12bP-5). */
type CheckTail = CheckStep;

export type DeferDraft = {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly untilMs: number;
  readonly reason: string;
};

export type MarketWatchStore = {
  readonly queueView: (league: LeagueId) => Result<QueueView, StoreReadError>;
  /** R7: one more miss. A refused write is logged and answered `Err`, never thrown. */
  readonly defer: (d: DeferDraft) => Promise<Result<void, StoreWriteError>>;
  readonly passTail: (p: PassDraft) => CheckTail;
};

const untimed = <T>(_name: string, read: () => T): T => read();

export const createMarketWatchStore = (deps: MarketWatchStoreDeps): MarketWatchStore => {
  const { writer, readDb, clocks, logger } = deps;
  const timed = deps.timed ?? untimed;

  const defer = async (d: DeferDraft): Promise<Result<void, StoreWriteError>> => {
    // A writer answers a Result: a rejection is a bug and reaches the pass's own catch (R6).
    const result = await writer.submit(deferOp({ ...d, nowMs: clocks.nowMs() }));
    if (!result.ok) {
      logger.error(
        { listingId: d.listingId, error: `${result.error.code}: ${result.error.detail}` },
        'market-watch deferral write failed',
      );
    }
    return result;
  };

  const passTail = (p: PassDraft): CheckTail => {
    const steps: CheckStep[] = [runRowStep(p.run)];
    if (p.vanish !== null && p.vanish.drafts.length > 0) {
      steps.push(
        vanishStep(p.vanish.drafts, {
          ts: p.run.ts,
          league: p.run.league,
          modVector: p.vanish.modVector,
          priorCheckId: p.vanish.priorCheckId,
        }),
      );
    }
    const reset = resetOp({ league: p.run.league, listingId: p.run.listingId, nowMs: p.run.ts });
    return {
      bytes: steps.reduce((sum, step) => sum + step.bytes, reset.bytes),
      run: (db, checkId) => {
        for (const step of steps) {
          step.run(db, checkId);
        }
        reset.run(db);
      },
    };
  };

  return {
    queueView: (league) => timed('market-watch.queueView', () => queueView(readDb, league, logger)),
    defer,
    passTail,
  };
};
