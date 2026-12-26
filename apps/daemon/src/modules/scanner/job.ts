// The scanner's PoE1 job spec (S29 R1): in-process, every 10 min with no back-off, paused while PoE2 runs (S28 R7).
import type { LeagueId } from '@exile-workbench/contracts';
import type { InProcessSpec, TickOutcome } from '@exile-workbench/workers';
import { SCANNER_ORIGIN } from './tick.ts';

const INTERVAL_MS = 600_000;

export const scannerJobSpec = (o: {
  /** The section's switch. */
  readonly enabled: () => boolean;
  readonly league: () => LeagueId | null;
  readonly tick: (signal: AbortSignal) => Promise<TickOutcome>;
}): InProcessSpec => ({
  kind: 'in-process',
  name: SCANNER_ORIGIN,
  game: 'poe1',
  intervalMs: INTERVAL_MS,
  ceilingMs: INTERVAL_MS,
  jitter: 0.1,
  standDownMs: INTERVAL_MS,
  degradedAfterMs: 1_800_000,
  presence: { policy: 'pause-while-other-game', unknown: 'run' },
  enabled: () => o.enabled() && o.league() !== null,
  tick: o.tick,
});
