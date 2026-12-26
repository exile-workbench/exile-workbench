// @layer module. S26 R5-R7, AC5, AC6: the registry holds PoE2's `backup` always and PoE1's `backup-poe1` beside it exactly while storeFor('poe1') is Ok, neither when the folder is refused, and /status lists each with its game.
// eslint-disable-next-line no-restricted-imports -- the backup folder judge runs on a real temp data folder (S10 R23)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import type { Status } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule } from './define-module.ts';
import {
  fakeSpawn,
  getStatus,
  reportClosed,
  runNow,
  settle,
  startRig,
} from './modules-backup.testing.ts';

const workersOf = (status: Status) =>
  status.workers.map((row) => ({ name: row.name, game: row.game, kind: row.kind }));

describe('backup per game', () => {
  const dirs: string[] = [];

  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-backup-games-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('with both stores open the registry holds backup with --game poe2 and backup-poe1 with --game poe1 only-while-closed unknown pause daily, with storeFor poe1 an Err backup only, and with the folder refused neither', async () => {
    const dataDir = tempDir();
    const fake = fakeSpawn();
    const both = await startRig({ dataDir, backup: {}, spawn: fake.spawn, poe1: 'open' });
    // Presence unknown pauses both jobs, a closed game lets a run-now of each through.
    expect([await runNow(both.app, 'backup'), await runNow(both.app, 'backup-poe1')]).toEqual([
      409, 409,
    ]);
    expect(fake.spawned).toEqual([]);
    await reportClosed(both.app);
    expect([await runNow(both.app, 'backup'), await runNow(both.app, 'backup-poe1')]).toEqual([
      202, 202,
    ]);
    await settle();
    const argvOf = (game: string): readonly string[] => [
      win32.join('C:\\ew-test-bin', 'ew-backup.exe'),
      '--data-dir',
      dataDir,
      '--backup-dir',
      win32.join(dataDir, 'backups'),
      '--game',
      game,
    ];
    expect(fake.spawned).toEqual([argvOf('poe2'), argvOf('poe1')]);
    // R14: the module's own stop ends both running children and writes both rows.
    await both.stopOf('backup')();
    expect(new Map(both.inserted.map((row) => [row.job, row.stopped_by]))).toEqual(
      new Map([
        ['backup', 'shutdown'],
        ['backup-poe1', 'shutdown'],
      ]),
    );
    await both.stopAll();

    const only = await startRig({ dataDir, backup: {}, spawn: fake.spawn, poe1: 'failed' });
    const onlyWorkers = workersOf(await getStatus(only.app));
    await only.stopAll();
    expect(onlyWorkers).toEqual([{ name: 'backup', game: 'poe2', kind: 'child' }]);

    const refused = await startRig({
      dataDir,
      backup: { dir: dataDir },
      spawn: fake.spawn,
      poe1: 'open',
    });
    const refusedWorkers = workersOf(await getStatus(refused.app));
    await refused.stopAll();
    expect(refusedWorkers).toEqual([]);
    expect(refused.rows.find((row) => row.name === 'backup')).toEqual({
      name: 'backup',
      state: 'off',
      error: 'backup dir refused: is-data-dir',
    });
  });

  it('/status workers holds one child row per job, games poe2 and poe1', async () => {
    const { spawn } = fakeSpawn();
    const rig = await startRig({ dataDir: tempDir(), backup: {}, spawn, poe1: 'open' });
    const workers = workersOf(await getStatus(rig.app));
    await rig.stopAll();

    expect(workers).toEqual([
      { name: 'backup', game: 'poe2', kind: 'child' },
      { name: 'backup-poe1', game: 'poe1', kind: 'child' },
    ]);
  });

  it('a backup-poe1 job that cannot be defined fails the module and leaves backup started', async () => {
    const taken = defineModule({
      name: 'taken',
      dependsOn: ['jobs'],
      optional: false,
      settings: z.object({}),
      register: async (ctx) => {
        ctx.jobs.define({
          name: 'backup-poe1',
          game: 'poe1',
          intervalMs: 1000,
          ceilingMs: 1000,
          jitter: 0,
          standDownMs: 1000,
          degradedAfterMs: 1000,
          presence: { policy: 'ignore', unknown: 'run' },
          enabled: () => true,
          tick: async () => Promise.resolve('unchanged'),
        });
        return Promise.resolve({});
      },
    });
    const { spawn } = fakeSpawn();
    const rig = await startRig({
      dataDir: tempDir(),
      backup: {},
      spawn,
      poe1: 'open',
      beforeBackup: taken,
    });
    const status = await getStatus(rig.app);
    await rig.stopAll();

    expect(rig.rows.find((row) => row.name === 'backup')?.state).toBe('failed');
    // An unstarted job has no next wake (the row of `taken`'s own unstarted job is the control).
    expect(status.workers.map((row) => [row.name, row.nextTick === null])).toEqual([
      ['backup-poe1', true],
      ['backup', false],
    ]);
  });
});
