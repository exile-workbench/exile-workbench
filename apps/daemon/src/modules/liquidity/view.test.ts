// @layer unit. S13 R21: the view peer the price module reads once per run.
import { describe, expect, it } from 'vitest';
import type { LiquidityStore } from '@exile-workbench/store';
import { liquidityViewOf } from './view.ts';

describe('liquidity view peer', () => {
  it('a read answers the view, a null category the empty view with no read, and a read error the unreadable kind', () => {
    const asked: [string, string | null][] = [];
    const rows = new Map([['explicit.stat_1', { ewma: 4, samples: 2 }]]);
    const ok: Pick<LiquidityStore, 'view'> = {
      view: (league, category) => {
        asked.push([league, category]);
        return { ok: true, value: rows };
      },
    };
    const failing: Pick<LiquidityStore, 'view'> = {
      view: () => ({ ok: false, error: { code: 'store.read', detail: 'locked' } }),
    };

    expect(liquidityViewOf(ok)('L', 'Ring')).toEqual({ view: rows });
    expect(liquidityViewOf(ok)('L', null)).toEqual({ view: new Map() });
    expect(asked).toEqual([['L', 'Ring']]);
    expect(liquidityViewOf(failing)('L', 'Ring')).toEqual({ unreadable: 'store.read' });
  });
});
