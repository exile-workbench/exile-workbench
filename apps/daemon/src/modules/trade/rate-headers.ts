// The rate header tap (S6 R24): the last `x-rate-limit-*` headers GGG sent per family on the own identity, for EE2's own limiter.
import type { Family } from '@exile-workbench/contracts';
import type { ObserveInput } from '@exile-workbench/trade';

const RATE_PREFIX = 'x-rate-limit-';
const RULES = `${RATE_PREFIX}rules`;
const NONE: Readonly<Record<string, string>> = {} as const;

export type RateHeaderTap = {
  readonly observe: (o: ObserveInput) => void;
  readonly headersOf: (family: Family) => Readonly<Record<string, string>>;
};

// Lower-cased rate headers only: never a cookie or another header of GGG's.
const rateHeadersOf = (headers: Readonly<Record<string, string>>): Record<string, string> => {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower.startsWith(RATE_PREFIX)) {
      kept[lower] = value;
    }
  }
  return kept;
};

/**
 * One budget, two consumers: the state is the account's, our price runs included. EE2 sees GGG's real rules and use,
 * so it paces itself to the budget the bank also gates; an answer without the rules (a 5xx, no answer) keeps the last.
 */
export const createRateHeaderTap = (): RateHeaderTap => {
  const last = new Map<Family, Readonly<Record<string, string>>>();
  return {
    observe: (o) => {
      if (o.spender !== 'own') {
        return;
      }
      const kept = rateHeadersOf(o.headers);
      if (RULES in kept) {
        last.set(o.family, kept);
      }
    },
    headersOf: (family) => last.get(family) ?? NONE,
  };
};
