// @layer module. S10 R23, AC23 (the module), R14: the backup module among presence, status and jobs, as modules-*.test.ts compose several modules; it judges its folder at register over temp folders, marks itself off naming the rule or defines the child job in the jobs registry.
// eslint-disable-next-line no-restricted-imports -- AC23 builds and removes its own temp data folder (S10 R23)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fakeSpawn,
  getStatus,
  reportClosed,
  runNow,
  settle,
  startRig,
} from './modules-backup.testing.ts';

describe('backup module', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a dir the guard refuses marks the module off naming the rule and /status.workers holds no backup row, and the absent dir defines the job with args naming <dataDir>\\backups', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-backup-module-'));
    dirs.push(dataDir);

    // The data folder itself is refused: is-data-dir (R23).
    const refusing = fakeSpawn();
    const refused = await startRig({ dataDir, backup: { dir: dataDir }, spawn: refusing.spawn });
    expect(refused.rows.find((row) => row.name === 'backup')).toEqual({
      name: 'backup',
      state: 'off',
      error: 'backup dir refused: is-data-dir',
    });
    const offStatus = await getStatus(refused.app);
    expect(offStatus.workers.map((row) => row.name)).toEqual([]);
    expect(offStatus.modules.find((row) => row.name === 'backup')?.state).toBe('off');
    await refused.stopAll();
    expect(refusing.spawned).toEqual([]);

    // No dir: <dataDir>\backups passes, the job is defined and a run-now spawns it with those args.
    const passing = fakeSpawn();
    const defined = await startRig({ dataDir, backup: {}, spawn: passing.spawn });
    expect(defined.rows.find((row) => row.name === 'backup')).toEqual({
      name: 'backup',
      state: 'ready',
      error: null,
    });
    const readyStatus = await getStatus(defined.app);
    expect(readyStatus.workers.map((row) => [row.name, row.kind])).toEqual([['backup', 'child']]);
    expect(await reportClosed(defined.app)).toBe(200);
    expect(await runNow(defined.app, 'backup')).toBe(202);
    await settle();
    expect(passing.spawned).toEqual([
      [
        win32.join('C:\\ew-test-bin', 'ew-backup.exe'),
        '--data-dir',
        dataDir,
        '--backup-dir',
        win32.join(dataDir, 'backups'),
        '--game',
        'poe2',
      ],
    ]);
    await defined.stopAll();
  });

  it("the backup module's own stop settles only after its running child's shutdown row is written (R14)", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-backup-module-'));
    dirs.push(dataDir);
    const fake = fakeSpawn();
    const rig = await startRig({ dataDir, backup: {}, spawn: fake.spawn });
    await reportClosed(rig.app);
    expect(await runNow(rig.app, 'backup')).toBe(202);
    await settle();
    expect(fake.spawned).toHaveLength(1);
    expect(rig.inserted).toEqual([]);

    // Only the backup module's stop: the jobs module's stopAll must not be what writes the row.
    await rig.stopOf('backup')();
    expect(rig.inserted).toHaveLength(1);
    expect(rig.inserted[0]).toMatchObject({
      job: 'backup',
      trigger: 'run-now',
      stopped_by: 'shutdown',
    });
    await rig.stopAll();
  });
});
