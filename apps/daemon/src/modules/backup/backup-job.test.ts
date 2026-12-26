// @layer unit. The backup child job's spec (S10 R24) and the module's settings section (S10 R23).
import { describe, expect, it } from 'vitest';
import { backupJobSpec } from './backup-job.ts';
import { BackupSettingsSchema } from './settings.ts';

describe('backup job', () => {
  it('the spec is child job backup of game poe2 with exe ew-backup.exe, args --data-dir, --backup-dir, --game poe2, the R24 values and presence only-while-closed with unknown pause', () => {
    const switches = { on: true };
    const spec = backupJobSpec({
      dataDir: 'D:\\ew\\data',
      dir: 'E:\\Backups',
      enabled: () => switches.on,
    });
    const { command, enabled, ...values } = spec;
    expect(values).toEqual({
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
    expect(command.exe).toBe('ew-backup.exe');
    expect(command.timeoutMs).toBe(3_600_000);
    expect(command.args()).toEqual([
      '--data-dir',
      'D:\\ew\\data',
      '--backup-dir',
      'E:\\Backups',
      '--game',
      'poe2',
    ]);
    expect(enabled()).toBe(true);
    switches.on = false;
    expect(enabled()).toBe(false);
  });
});

describe('backup settings', () => {
  it('an empty section is enabled with no dir, a dir is kept, and an unknown key or a wrong type fails', () => {
    expect(BackupSettingsSchema.parse({})).toEqual({ enabled: true });
    expect(BackupSettingsSchema.parse({ enabled: false, dir: 'E:\\Backups' })).toEqual({
      enabled: false,
      dir: 'E:\\Backups',
    });
    expect(BackupSettingsSchema.safeParse({ folder: 'E:\\Backups' }).success).toBe(false);
    expect(BackupSettingsSchema.safeParse({ dir: 7 }).success).toBe(false);
    expect(BackupSettingsSchema.safeParse({ dir: undefined }).success).toBe(false);
  });
});
