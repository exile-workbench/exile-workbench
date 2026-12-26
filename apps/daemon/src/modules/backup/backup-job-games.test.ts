// @layer unit. S26 R5, AC5: the backup child job's spec per game, PoE2's as S10 R24 wrote it.
import { describe, expect, it } from 'vitest';
import { backupJobSpec } from './backup-job.ts';

const FOLDERS = {
  dataDir: 'D:\\ew\\data',
  dir: 'E:\\Backups',
  enabled: () => true,
} as const;
const FOLDER_ARGS = ['--data-dir', 'D:\\ew\\data', '--backup-dir', 'E:\\Backups'] as const;

const partsOf = ({ command, enabled, ...values }: ReturnType<typeof backupJobSpec>) => {
  const { args, ...fixed } = command;
  return { values, fixed, args: args(), enabled };
};

describe('backup job per game', () => {
  it('the poe1 spec equals the poe2 spec but name backup-poe1, game poe1 and args --game poe1, and the poe2 spec equals the M2 spec field for field', () => {
    const m2 = partsOf(backupJobSpec(FOLDERS));
    const poe2 = partsOf(backupJobSpec({ ...FOLDERS, game: 'poe2' }));
    const poe1 = partsOf(backupJobSpec({ ...FOLDERS, game: 'poe1' }));

    expect(poe2).toEqual(m2);
    expect(poe2.values).toEqual({
      kind: 'child',
      name: 'backup',
      game: 'poe2',
      intervalMs: 86_400_000,
      ceilingMs: 86_400_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 259_200_000,
      presence: { policy: 'only-while-closed', unknown: 'pause' },
      gatedRetryMs: 60_000,
      warmUpMs: 120_000,
    });
    expect(poe2.fixed).toEqual({ exe: 'ew-backup.exe', timeoutMs: 3_600_000 });
    expect(poe2.args).toEqual([...FOLDER_ARGS, '--game', 'poe2']);

    expect(poe1).toEqual({
      ...poe2,
      values: { ...poe2.values, name: 'backup-poe1', game: 'poe1' },
      args: [...FOLDER_ARGS, '--game', 'poe1'],
    });
  });
});
