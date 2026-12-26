// The backup module: judges the backup folder on real paths, then defines the store's ew-backup.exe child job of each open game in the jobs registry, or marks itself off naming the rule.
// eslint-disable-next-line no-restricted-imports -- the target guard's real-path port is fs.realpathSync.native
import { existsSync, realpathSync } from 'node:fs';
import type { Game } from '@exile-workbench/contracts';
import { defineModule } from '../../define-module.ts';
import { backupJobSpec } from './backup-job.ts';
import { BackupSettingsSchema } from './settings.ts';
import { installDirOf, judgeTarget } from './target.ts';

export const backupModule = defineModule({
  name: 'backup',
  dependsOn: ['jobs'],
  optional: true,
  settings: BackupSettingsSchema,
  register: async (ctx) => {
    const { enabled, dir } = ctx.settings;
    const target = judgeTarget({
      dir,
      dataDir: ctx.dataDir,
      installDir: installDirOf(ctx.binDir, existsSync),
      realpath: (path) => realpathSync.native(path),
    });
    // A refused folder is no failure of the daemon, the module is off and no job exists.
    if (!target.ok) {
      ctx.status.off(`backup dir refused: ${target.rule}`);
      return Promise.resolve({});
    }
    const folders = { dataDir: ctx.dataDir, dir: target.dir, enabled: () => enabled } as const;
    // PoE1's job exists exactly while its store is open.
    const games: readonly Game[] = ctx.storeFor?.('poe1').ok === true ? ['poe2', 'poe1'] : ['poe2'];
    // Each job starts with its own define: a throw of the second never leaves `backup` unstarted.
    const jobs = games.map((game) => {
      const job = ctx.jobs.define(backupJobSpec({ ...folders, game }));
      job.start();
      return job;
    });
    // The daemon's close waits for the running children's end and their rows, before the store closes.
    return Promise.resolve({
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
    });
  },
});
