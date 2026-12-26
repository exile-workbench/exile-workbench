// A job in words (S15a R8, R21, R22, amended 20.12.2026): its name, its last outcome and its pause, one table for the Jobs and Status screens and every "is off" note. Pure.
import type { Game, WorkerRow } from '@exile-workbench/contracts';
import * as watchOff from '@exile-workbench/contracts/watch-off';
import { GAME_LABEL } from '../../header-league.ts';
import { fmtClock } from '../../shell/time.ts';

export type WordChip = {
  readonly text: string;
  readonly variant: 'pos' | 'muted' | 'warn' | 'danger';
};

/** The last run of a job that never ran. */
export const NOT_RUN = 'not run yet';

/** The job without its game, in words the overlay shares (S20 R31). */
export const jobWords = watchOff.jobWords;

/** `Store backup, PoE2`: the id stays on the hover. */
export const jobName = (id: string, game: Game | null): string =>
  game === null ? jobWords(id) : `${jobWords(id)}, ${GAME_LABEL[game]}`;

const OUTCOMES = {
  changed: { text: 'changed', variant: 'pos' },
  unchanged: { text: 'no change', variant: 'muted' },
  yielded: { text: 'postponed', variant: 'warn' },
  failed: { text: 'failed', variant: 'danger' },
} as const satisfies Record<NonNullable<WorkerRow['lastOutcome']>, WordChip>;

export const outcomeChip = (outcome: WorkerRow['lastOutcome']): WordChip | null =>
  outcome === null ? null : OUTCOMES[outcome];

/** A job the runner rests after repeated failures. */
export const pausedText = (untilMs: number): string => `paused until ${fmtClock(untilMs)}`;
