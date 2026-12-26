// @layer module. S28 R10, AC10: the game-indexed shop and sales peers through registerModules, absent until their provider registered.
import type { SalesWatchPeer, ShopWatchPeer } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule, type Peers } from './define-module.ts';
import { testModuleContext } from './module-context.testing.ts';
import { registerModules, type RegistryRow } from './modules.ts';

const shopOf = (account: string): ShopWatchPeer => ({
  account: () => account,
  listings: () => ({ ok: true, value: [] }),
  lastBaseline: () => null,
});

const salesOf = (): SalesWatchPeer => ({
  soldOf: () => ({ ok: true, value: null }),
  soldMap: () => ({ ok: true, value: new Map() }),
});

const stub = (name: string, provides: Partial<Peers>) =>
  defineModule({
    name,
    dependsOn: [],
    settings: z.strictObject({}),
    optional: true,
    register: async () => Promise.resolve({ provides }),
  });

describe('game-indexed peers', () => {
  it('shopWatchFor and salesWatchFor are optional peers, poe2 answers shopWatch and salesWatch, and a module providing them registers', async () => {
    const seen: { peers: Peers | null } = { peers: null };
    const atRegister: unknown[] = [];
    const reader = defineModule({
      name: 'reader',
      dependsOn: [],
      settings: z.strictObject({}),
      optional: true,
      register: async (ctx) => {
        atRegister.push(ctx.peers.shopWatchFor, ctx.peers.salesWatchFor);
        seen.peers = ctx.peers;
        return Promise.resolve({});
      },
    });
    const shop = { poe1: shopOf('poe1 shop'), poe2: shopOf('poe2 shop') };
    const sales = { poe1: salesOf(), poe2: salesOf() };
    const modules = [
      reader,
      stub('shop', { shopWatch: shop.poe2, shopWatchFor: (game) => shop[game] }),
      stub('sales', { salesWatch: sales.poe2, salesWatchFor: (game) => sales[game] }),
    ];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));

    const run = await registerModules({
      modules,
      rows,
      contextFor: (name) => testModuleContext(name),
      settingsFor: () => ({}),
      onStop: () => undefined,
    });

    expect(run).toEqual({ ok: true, value: undefined });
    expect(rows.map((row) => row.state)).toEqual(['ready', 'ready', 'ready']);
    // A module registered before the providers sees none at register and reads them at each later use.
    expect(atRegister).toEqual([undefined, undefined]);
    const peers = seen.peers;
    expect(peers?.shopWatchFor?.('poe2')).toBe(peers?.shopWatch);
    expect(peers?.salesWatchFor?.('poe2')).toBe(peers?.salesWatch);
    expect(peers?.shopWatchFor?.('poe1')).toBe(shop.poe1);
    expect(peers?.salesWatchFor?.('poe1')).toBe(sales.poe1);
  });
});
