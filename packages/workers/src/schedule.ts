// The job abstraction's pure schedule math (ADR-0003 "Background work", S8 R27): first wake, jitter, back-off, stand-down, presence.

export type TickOutcome = 'changed' | 'unchanged' | 'yielded' | 'failed';

export type PresenceState = 'running' | 'closed' | 'unknown';

/** `pause-while-other-game` (S28 R7): the registry maps the report by the job's game, the gate reads it as the other two. */
export type PresencePolicy =
  'ignore' | 'pause-while-playing' | 'only-while-closed' | 'pause-while-other-game';

/** Failed ticks in a row that stand a job down (ADR-0003). */
export const STAND_DOWN_AFTER_FAILURES = 3;

/** The first wake, uniform in [0, intervalMs) for an rng in [0, 1). */
export const firstWakeMs = (o: {
  readonly intervalMs: number;
  readonly rng: () => number;
}): number => Math.floor(o.rng() * o.intervalMs);

/** A wait of `baseMs` ± `jitter` (a fraction), uniform over the rng, rounded to whole ms. */
export const jitteredMs = (o: {
  readonly baseMs: number;
  readonly jitter: number;
  readonly rng: () => number;
}): number => o.baseMs + Math.round(o.baseMs * o.jitter * (2 * o.rng() - 1));

/** The base interval after a tick: `unchanged` doubles toward the ceiling, `changed` resets, the rest keep it. */
export const nextBaseMs = (o: {
  readonly currentMs: number;
  readonly outcome: TickOutcome;
  readonly intervalMs: number;
  readonly ceilingMs: number;
}): number => {
  if (o.outcome === 'changed') {
    return o.intervalMs;
  }
  return o.outcome === 'unchanged' ? Math.min(o.currentMs * 2, o.ceilingMs) : o.currentMs;
};

/** Failed ticks running: `failed` adds one, `yielded` keeps the run (a hold sits between failures), the rest end it. */
export const failuresAfter = (count: number, outcome: TickOutcome): number => {
  if (outcome === 'failed') {
    return count + 1;
  }
  return outcome === 'yielded' ? count : 0;
};

/** Whether the presence policy lets a tick run; `ignore` never reads presence. */
export const presenceAllows = (o: {
  readonly policy: PresencePolicy;
  readonly unknown: 'run' | 'pause';
  readonly read: () => PresenceState;
}): boolean => {
  if (o.policy === 'ignore') {
    return true;
  }
  const state = o.read();
  if (state === 'unknown') {
    return o.unknown === 'run';
  }
  // Both policies other than `ignore` run only while the game is known closed: they differ in their unknown answer.
  return state === 'closed';
};
