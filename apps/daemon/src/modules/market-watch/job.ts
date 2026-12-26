// The market-watch job spec per game (S12b R16, D-S12bP-12, S28 R4): in-process, every 30 min toward a 6 h ceiling, PoE2's
// presence ignored, PoE1's paused while PoE2 runs (S28 R7). `background.enabled` is the bank's own: with it off the bank refuses every background acquire
// `background-off`, so nothing is sent and the tick answers `yielded`.
import type { Game } from '@exile-workbench/contracts';
import type { InProcessSpec, TickOutcome } from '@exile-workbench/workers';

/** What a game's job differs by. */
const JOB_OF = {
  poe2: { name: 'market-watch-poe2', presence: { policy: 'ignore', unknown: 'run' } },
  poe1: {
    name: 'market-watch-poe1',
    presence: { policy: 'pause-while-other-game', unknown: 'run' },
  },
} as const satisfies Readonly<Record<Game, Pick<InProcessSpec, 'name' | 'presence'>>>;
/** R16: the interval R7's deferral counts in. */
export const MARKET_WATCH_INTERVAL_MS = 1_800_000;

export const marketWatchJobSpec = (o: {
  /** Absent = poe2. */
  readonly game?: Game;
  readonly enabled: () => boolean;
  readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
}): InProcessSpec => ({
  kind: 'in-process',
  name: JOB_OF[o.game ?? 'poe2'].name,
  game: o.game ?? 'poe2',
  intervalMs: MARKET_WATCH_INTERVAL_MS,
  ceilingMs: 21_600_000,
  // Not in the spec: shop-watch's shape (jitter 0.1, stand-down one interval, degraded after 3 ceilings).
  jitter: 0.1,
  standDownMs: MARKET_WATCH_INTERVAL_MS,
  degradedAfterMs: 64_800_000,
  presence: JOB_OF[o.game ?? 'poe2'].presence,
  enabled: o.enabled,
  tick: o.tick,
});

/** R16 without `background.enabled` (D-S12bP-12): the section on, a league and a watched account. */
export const enabledOf =
  (o: {
    readonly section: () => boolean;
    readonly league: () => string | null;
    readonly account: () => string | null;
  }) =>
  (): boolean => {
    const league = o.league();
    return o.section() && league !== null && league !== '' && o.account() !== null;
  };
