// @layer module. S30 R2, AC3: liquidityFor poe2 is the liquidity peer itself, and poe1 answers while its store is open only.
import type { Game } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { liquidityModule } from './index.ts';

type StoreFor = NonNullable<BaseContext['storeFor']>;

describe('liquidityFor', () => {
  const opened: TestStore[] = [];
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0)) {
      await stop();
    }
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const start = async (poe1: 'open' | 'failed' | 'absent') => {
    const stores: Readonly<Record<Game, TestStore>> = {
      poe1: createTestStore({ folders: migrationFolders() }),
      poe2: createTestStore({ folders: migrationFolders() }),
    };
    opened.push(stores.poe1, stores.poe2);
    const storeFor: StoreFor = (game) =>
      game === 'poe2' || poe1 === 'open'
        ? { ok: true, value: stores[game].store }
        : { ok: false, error: { code: 'store.unavailable', game } };
    const started = await liquidityModule.start(
      testModuleContext('liquidity', {
        store: stores.poe2.store,
        ...(poe1 === 'absent' ? {} : { storeFor }),
      }),
      {},
    );
    stops.push(async () => started.stop?.());
    return started.provides ?? {};
  };

  it('liquidityFor poe2 and liquidity are the same object, and liquidityFor poe1 is undefined while storeFor poe1 is Err', async () => {
    const both = await start('open');
    expect(both.liquidity).toBeDefined();
    expect(both.liquidityFor?.('poe2')).toBe(both.liquidity);
    const poe1 = both.liquidityFor?.('poe1');
    expect(poe1).not.toBe(both.liquidity);
    expect(poe1?.status()).toEqual({ backlog: 0, unreadable: 0, stuck: null, error: null });

    for (const state of ['failed', 'absent'] as const) {
      const alone = await start(state);
      expect(alone.liquidityFor?.('poe2')).toBe(alone.liquidity);
      expect([state, typeof alone.liquidityFor, alone.liquidityFor?.('poe1')]).toEqual([
        state,
        'function',
        undefined,
      ]);
    }
  });
});
