// rebaseRefusal (S37 R11, review C1, NC1): a pass that holds an exalted-quoted overview is re-based only at an
// exalted per divine the core guard (S17 R11) would store as it came. At a rate the guard clamps (10x over or under the
// last 6 passes) nothing is re-based: with a divine-quoted Currency only the exalted-quoted types are left out and the
// rest is stored (the guard then heals through the stored `core.raw`); with an exalted-quoted Currency the whole pass is.
import type { NinjaExchangeOverview, NinjaPriceTable, NinjaType } from '@exile-workbench/contracts';
import { guardCoreRates } from './core-guard.ts';
import {
  exaltedPerDivineOf,
  exchangeInDivines,
  isExaltedQuoted,
  isPositive,
  type PassBody,
} from './rebase.ts';

/** `pass`: the Currency itself is exalted-quoted, the pass is refused; `types`: only `types` are left out. */
export type RebaseRefusal = {
  readonly scope: 'pass' | 'types';
  readonly types: readonly NinjaType[];
  /** The pass's raw exalted per divine and the bound the guard would store instead. */
  readonly raw: number;
  readonly bound: number;
  readonly why: string;
};

type CurrencyBody = { readonly type: 'Currency'; readonly overview: NinjaExchangeOverview };

const isCurrency = (body: PassBody): body is CurrencyBody => body.type === 'Currency';

const whyOf = (o: Omit<RebaseRefusal, 'why'>): string =>
  `poe.ninja quoted ${o.types.join(', ')} in exalted at ${String(o.raw)} exalted per divine, outside 10x of its last 6 passes (bound ${String(o.bound)}): ${o.scope === 'pass' ? 'the pass is not re-based and not stored' : 'those types are left out of the pass'}`;

/**
 * Why the pass is not re-based, or null when it may be: no overview quoted in exalted, no readable rate (checkAnswer and
 * derive refuse that pass on their own), or an exalted per divine the core guard keeps as it came. `history` is the 6
 * newest earlier rows' tables, newest first, as derive reads them.
 */
export const rebaseRefusal = (input: {
  readonly bodies: readonly PassBody[];
  readonly history: readonly (NinjaPriceTable | null)[];
}): RebaseRefusal | null => {
  const types = input.bodies.filter((b) => isExaltedQuoted(b.overview)).map((b) => b.type);
  const currency = input.bodies.find(isCurrency);
  const exaltedPerDivine = currency === undefined ? null : exaltedPerDivineOf(currency.overview);
  if (types.length === 0 || currency === undefined || exaltedPerDivine === null) {
    return null;
  }
  const divineChaos = exchangeInDivines(currency.overview, exaltedPerDivine).core?.rates?.['chaos'];
  if (!isPositive(divineChaos)) {
    return null;
  }
  const clamped = guardCoreRates({ divineChaos, exaltedPerDivine, history: input.history }).core
    ?.exalted;
  if (clamped === undefined) {
    return null;
  }
  const refusal = {
    scope: isExaltedQuoted(currency.overview) ? 'pass' : 'types',
    types,
    raw: clamped.raw,
    bound: clamped.bound,
  } as const;
  return { ...refusal, why: whyOf(refusal) };
};
