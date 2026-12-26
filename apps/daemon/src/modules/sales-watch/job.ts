// The sales-watch job spec per game (S12c R19, S28 R5): in-process, twice an hour, doubling toward 2 h on an unknown shape,
// PoE2's presence ignored, PoE1's paused while PoE2 runs (S28 R7). Jitter, stand-down and degraded-after take shop-watch's rule (Q-S12cP-3): 0.1, 1 h, three ceilings.
import type { Game } from '@exile-workbench/contracts';
import type { InProcessSpec, TickOutcome } from '@exile-workbench/workers';
import { SALES_ORIGIN, SALES_ORIGIN_POE1 } from './tick.ts';

const CEILING_MS = 7_200_000;

/** What a game's job differs by. */
const JOB_OF = {
  poe2: { name: SALES_ORIGIN, presence: { policy: 'ignore', unknown: 'run' } },
  poe1: { name: SALES_ORIGIN_POE1, presence: { policy: 'pause-while-other-game', unknown: 'run' } },
} as const satisfies Readonly<Record<Game, Pick<InProcessSpec, 'name' | 'presence'>>>;

export const salesWatchJobSpec = (o: {
  /** Absent = poe2. */
  readonly game?: Game;
  readonly enabled: () => boolean;
  readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
}): InProcessSpec => ({
  kind: 'in-process',
  name: JOB_OF[o.game ?? 'poe2'].name,
  game: o.game ?? 'poe2',
  intervalMs: 1_800_000,
  ceilingMs: CEILING_MS,
  jitter: 0.1,
  standDownMs: 3_600_000,
  degradedAfterMs: 3 * CEILING_MS,
  presence: JOB_OF[o.game ?? 'poe2'].presence,
  enabled: o.enabled,
  tick: o.tick,
});
