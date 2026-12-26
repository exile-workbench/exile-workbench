// S13 R21: the liquidity read the price module hands a run: the view of its league and category, the empty view for no
// category (no read), the read error's kind when it fails.
import type { LiquidityView } from '@exile-workbench/pricing';
import type { LiquidityStore } from '@exile-workbench/store';

export type LiquidityRead = { readonly view: LiquidityView } | { readonly unreadable: string };

export const liquidityViewOf =
  (store: Pick<LiquidityStore, 'view'>) =>
  (league: string, category: string | null): LiquidityRead => {
    if (category === null) {
      return { view: new Map() };
    }
    const read = store.view(league, category);
    return read.ok ? { view: read.value } : { unreadable: read.error.code };
  };
