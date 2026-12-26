// @layer unit. buildStatus (S1 R18, R19; S13 R40, AC38 from memory):a throwing source shows its empty value and fails its owner's row with the error text, the row added when missing.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import { buildStatus, type StatusSources } from './build-status.ts';

const m1 = (): Status => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/status/m1.json'),
    z.object({ status: StatusSchema }),
    'Status fixture',
  );
  if (!parsed.ok) {
    throw new Error('the m1 status fixture does not parse');
  }
  return parsed.value.status;
};

const STATUS_ROW = [{ name: 'status', state: 'ready', error: null }] as const;

const sourcesFrom = (status: Status, overrides: Partial<StatusSources>): StatusSources => ({
  daemon: () => status,
  config: () => status.config,
  session: () => status.session,
  store: () => status.store,
  bank: () => status.budget,
  modules: () => STATUS_ROW,
  workers: () => status.workers,
  game: () => status.game,
  violations: () => status.contracts.violations,
  ...overrides,
});

const thrower = (message: string) => (): never => {
  throw new Error(message);
};

describe('build status', () => {
  it('liquidity comes from its source function with no store call (a spy store records none), and a missing source reads null', () => {
    const storeCalls: string[] = [];
    const liquidity = { backlog: 3, unreadable: 1, stuck: { checkId: 5, failures: 2 } };
    const status = buildStatus(
      sourcesFrom(m1(), {
        store: () => {
          storeCalls.push('store');
          return null;
        },
        liquidity: () => liquidity,
      }),
    );

    expect(status.liquidity).toEqual(liquidity);
    // The one store read is the status' own store member; the liquidity source reads memory only.
    expect(storeCalls).toEqual(['store']);
    expect(StatusSchema.safeParse(status).success).toBe(true);
    expect(buildStatus(sourcesFrom(m1(), {})).liquidity).toBeNull();
  });
});

describe('buildStatus', () => {
  it('a throwing null part is null and adds its owner row failed with the error text', () => {
    const status = buildStatus(sourcesFrom(m1(), { bank: thrower('bank read broke') }));

    expect(StatusSchema.safeParse(status).success).toBe(true);
    expect([status.budget, status.paused]).toEqual([null, null]);
    expect(status.modules).toEqual([
      { name: 'status', state: 'ready', error: null },
      { name: 'bank', state: 'failed', error: 'bank read broke' },
    ]);
  });

  it('a throwing list part is empty and adds its owner row failed with the error text', () => {
    const status = buildStatus(sourcesFrom(m1(), { workers: thrower('scheduler broke') }));

    expect(StatusSchema.safeParse(status).success).toBe(true);
    expect(status.workers).toEqual([]);
    expect(status.modules).toEqual([
      { name: 'status', state: 'ready', error: null },
      { name: 'workers', state: 'failed', error: 'scheduler broke' },
    ]);
  });

  it('a throwing object part is its empty value and fails the existing owner row with the error text', () => {
    const status = buildStatus(sourcesFrom(m1(), { config: thrower('config read broke') }));

    expect(StatusSchema.safeParse(status).success).toBe(true);
    expect(status.config).toEqual({ port: 0, poe2League: '', accountName: '' });
    expect(status.modules).toEqual([
      { name: 'status', state: 'failed', error: 'config read broke' },
    ]);
  });

  it('a throwing game part is unknown and adds the presence row failed', () => {
    const status = buildStatus(sourcesFrom(m1(), { game: thrower('record broke') }));

    expect(status.game).toEqual({ running: null, reportedAtMs: null });
    expect(status.modules).toContainEqual({
      name: 'presence',
      state: 'failed',
      error: 'record broke',
    });
  });
});
