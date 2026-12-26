// toAgentRates (S8 R32): a ready view as S1's AgentRatesAnswer, chaos per unit of each trade2 id, keys ordinal-sorted; null for a missing view.
import { ChaosSchema, type AgentRatesAnswer } from '@exile-workbench/contracts';
import type { NinjaView } from './types.ts';

export const toAgentRates = (view: NinjaView): AgentRatesAnswer | null => {
  if (view.kind !== 'ready') {
    return null;
  }
  const { league, table, from } = view;
  const rates = Object.entries(table.byTradeId)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, rate]) => [id, ChaosSchema.parse(rate)] as const);
  return {
    ok: true,
    game: 'poe2',
    league,
    fetchedAt: new Date(from.downloadedMs).toISOString(),
    unit: 'chaos',
    perDivine: { chaos: table.divineChaos, exalted: table.exaltedPerDivine },
    rates: Object.fromEntries(rates),
    ratesFrom: from,
  };
};
