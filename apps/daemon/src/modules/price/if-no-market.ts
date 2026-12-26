// The paid ask of a built input (S19 D18, 14.12.2026): its search, then, when that finds no market, its ask of the poe.ninja
// pass, each through the one paid ask with its own hash and row; the answer names the lines of the ask it came from: paidOrPass.
import type { PriceAnswer, Result } from '@exile-workbench/contracts';
import type { Rung0Outcome } from '@exile-workbench/game-data';
import { withWarningsAfter } from '../../price-warnings.ts';
import type { HUNG_UP, PaidAsk } from './ask.ts';
import type { RefusalReply } from './refusal.ts';

type Answered = Result<PriceAnswer, RefusalReply | typeof HUNG_UP>;
type BuiltInput = Extract<Rung0Outcome, { readonly kind: 'input' }>;

export const paidOrPass = async (
  paid: (ask: PaidAsk) => Promise<Answered>,
  built: BuiltInput,
  ask: Omit<PaidAsk, 'input' | 'rung0Hash'>,
): Promise<Answered> => {
  const { input, rung0Hash, warnings, ifNoMarket } = built;
  const searched = await paid({ ...ask, input, rung0Hash });
  if (ifNoMarket === undefined || !searched.ok || searched.value.status !== 'no-market') {
    return withWarningsAfter(searched, warnings);
  }
  const byPass = await paid({
    ...ask,
    input: ifNoMarket.input,
    rung0Hash: ifNoMarket.rung0Hash,
  });
  // The pass's answer spends nothing (S1 R16): the search before it is named here, its spend is in its own row.
  const { searches } = searched.value.spend;
  const first = `the trade search before it found no market (searches: ${String(searches)})`;
  return withWarningsAfter(byPass, [first, ...ifNoMarket.warnings]);
};
