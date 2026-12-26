// @layer unit. S26 R7, AC6: the jobs list shows PoE2's backup and PoE1's as two rows, each with its game's label.
import type { Status, WorkerRow } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { workerRows } from './status-view.ts';

const READ_AT = 1789990060000;

const backupRow = (name: string, game: 'poe1' | 'poe2'): WorkerRow => ({
  name,
  game,
  enabled: true,
  lastTick: READ_AT - 120000,
  nextTick: null,
  lastOutcome: 'changed',
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'child',
  progress: null,
});

const STATUS: Status = {
  ok: true,
  version: '0.1.0',
  revision: '1638d16',
  protocol: 1,
  uptimeMs: 360000,
  ready: true,
  config: { port: 17860, poe2League: 'Standard', accountName: 'exile' },
  session: true,
  store: null,
  modules: [],
  workers: [backupRow('backup', 'poe2'), backupRow('backup-poe1', 'poe1')],
  ninja: null,
  liquidity: null,
  budget: null,
  paused: null,
  game: { running: false, reportedAtMs: READ_AT - 5000 },
  contracts: { violations: {} },
} as const;

describe('Jobs rows per game', () => {
  it('a status with backup and backup-poe1 shows two rows named PoE2 and PoE1', () => {
    expect(workerRows(STATUS, READ_AT).map((row) => [row.id, row.name])).toEqual([
      ['backup', 'Store backup, PoE2'],
      ['backup-poe1', 'Store backup, PoE1'],
    ]);
  });
});
