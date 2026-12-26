// The stash-watch PoE1 job spec (S29 R6): in-process, every 10 min, paused while PoE2 runs (S28 R7).
import type { LeagueId } from '@exile-workbench/contracts';
import type { InProcessSpec } from '@exile-workbench/workers';
import { STASH_ORIGIN } from './walk.ts';

const INTERVAL_MS = 600_000;

export const stashJobSpec = (o: {
  /** The section's switch. */
  readonly enabled: () => boolean;
  readonly league: () => LeagueId | null;
  readonly account: () => string | null;
  readonly tick: InProcessSpec['tick'];
}): InProcessSpec => ({
  kind: 'in-process',
  name: STASH_ORIGIN,
  game: 'poe1',
  intervalMs: INTERVAL_MS,
  ceilingMs: 3_600_000,
  jitter: 0.1,
  standDownMs: INTERVAL_MS,
  degradedAfterMs: 10_800_000,
  presence: { policy: 'pause-while-other-game', unknown: 'run' },
  enabled: () => o.enabled() && o.league() !== null && o.account() !== null,
  tick: o.tick,
});
