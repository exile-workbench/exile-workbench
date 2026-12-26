// The grading child jobs' specs (S18 R1, R2, S30 R6): the worker entry on the daemon's own node.exe once a day while the game is closed, paused while presence is unknown.
import { join } from 'node:path';
import type { Game, LeagueId } from '@exile-workbench/contracts';
import type { ChildSpec } from '@exile-workbench/workers';
import { createFsAdapter } from '../../adapters/fs.ts';
import { rulesOf } from './worker-paths.ts';

const DAY_MS = 86_400_000;

type GradingJob = {
  /** Absent = `poe2`. */
  readonly game?: Game;
  readonly dataDir: string;
  readonly paths: { readonly entry: string; readonly rules: string };
  readonly execPath: string;
  readonly league: () => LeagueId | null;
  readonly enabled: () => boolean;
};

/** R1's values; `league` and `enabled` are read per wake, the args per run (R2). */
export const gradingJobSpec = ({ game = 'poe2', ...o }: GradingJob): ChildSpec => ({
  kind: 'child',
  name: `grading-${game}`,
  game,
  intervalMs: DAY_MS,
  ceilingMs: DAY_MS,
  jitter: 0.1,
  standDownMs: 3_600_000,
  degradedAfterMs: 3 * DAY_MS,
  presence: { policy: 'only-while-closed', unknown: 'pause' },
  enabled: () => o.enabled() && o.league() !== null,
  command: {
    exe: o.execPath,
    args: () => [
      o.paths.entry,
      '--data-dir',
      o.dataDir,
      '--game',
      game,
      '--league',
      o.league() ?? '',
      '--rules',
      o.paths.rules,
    ],
    timeoutMs: 1_800_000,
  },
  gatedRetryMs: 60_000,
  warmUpMs: 900_000,
});

/** S30 R6, R10: PoE1's job over its own rule folder (`paths.rules` is PoE2's), disabled while its lock has not shipped. */
export const poe1GradingJobSpec = (o: Omit<GradingJob, 'game'>): ChildSpec => {
  const rules = rulesOf(o.paths, 'poe1');
  // Read once, at register: the bundle's files do not change under a running daemon.
  const lockShipped = createFsAdapter().identity(join(rules, 'rules.lock.json')) !== null;
  return gradingJobSpec({
    ...o,
    game: 'poe1',
    paths: { ...o.paths, rules },
    enabled: () => lockShipped && o.enabled(),
  });
};
