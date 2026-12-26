// The backup child job's spec per game (S10 R24, S26 R5): S9's ew-backup.exe once a day while the game is closed, paused while presence is unknown (E-S10-1).
import type { Game } from '@exile-workbench/contracts';
import type { ChildSpec } from '@exile-workbench/workers';

const DAY_MS = 86_400_000;

// D-S25-3: PoE2's job keeps the name its `job_runs` history holds.
const JOB_NAME = { poe2: 'backup', poe1: 'backup-poe1' } as const satisfies Record<Game, string>;

/**
 * R24's values, the same for both games but the name, the game and `--game` (S26 R5). `dir` is the folder
 * `judgeTarget` passed, `enabled` reads the settings per call, `game` absent = `poe2`.
 */
export const backupJobSpec = ({
  game = 'poe2',
  ...o
}: {
  readonly dataDir: string;
  readonly dir: string;
  readonly enabled: () => boolean;
  readonly game?: Game;
}): ChildSpec => ({
  kind: 'child',
  name: JOB_NAME[game],
  game,
  intervalMs: DAY_MS,
  ceilingMs: DAY_MS,
  jitter: 0.1,
  standDownMs: 3_600_000,
  degradedAfterMs: 3 * DAY_MS,
  presence: { policy: 'only-while-closed', unknown: 'pause' },
  enabled: o.enabled,
  command: {
    exe: 'ew-backup.exe',
    args: () => ['--data-dir', o.dataDir, '--backup-dir', o.dir, '--game', game],
    timeoutMs: 3_600_000,
  },
  gatedRetryMs: 60_000,
  warmUpMs: 120_000,
});
