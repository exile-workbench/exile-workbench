// S13 R22: the blended drop key, the learned EWMA over S4's class prior with the read clamped at 20.
import type { KeyedStat, LiquidityRow, LiquidityView, StatFilter } from '../types.ts';
import { valueKeyOf } from './value-key.ts';

/** The READ clamps the stored EWMA (`Ladder/DropOrder.cs:274`). */
const READ_CLAMP = 20;
const PRIOR_WEIGHT = 3;
const LEARNED_SAMPLES = 9;

/** `(s e + 3 prior) / (s + 3)` with `s = max(0, samples)`, `e = min(ewma, 20)`, `learned` from 9 samples. */
export const blendedKey = (prior: number, row: LiquidityRow | null): KeyedStat => {
  if (row === null) {
    return { key: prior, source: 'prior' };
  }
  const samples = Math.max(0, row.samples);
  const ewma = Math.min(row.ewma, READ_CLAMP);
  return {
    key: (samples * ewma + PRIOR_WEIGHT * prior) / (samples + PRIOR_WEIGHT),
    source: samples >= LEARNED_SAMPLES ? 'learned' : 'blended',
  };
};

/** R22's lookup: the value key's row first, else the first trade id's row, else the prior. */
export const keyedStat = (
  stat: Pick<StatFilter, 'tradeIds' | 'sourceTiers' | 'sourceNames'>,
  ctx: { readonly prior: number; readonly view: LiquidityView },
): KeyedStat => {
  const valueKey = valueKeyOf(stat);
  const tradeId = stat.tradeIds[0];
  const row =
    (valueKey === null ? undefined : ctx.view.get(valueKey)) ??
    (tradeId === undefined ? undefined : ctx.view.get(tradeId)) ??
    null;
  return blendedKey(ctx.prior, row);
};
