// R28: the most repeated exact ask among the kept asks.
import type { CurrencyId } from '@exile-workbench/contracts';
import { MIN_COMPARABLES } from '../constants.ts';

/** What the mode reads of a kept ask. */
export type ModeAsk = {
  readonly amount: number;
  readonly currency: CurrencyId;
  readonly chaos: number;
};

export type Mode = {
  readonly amount: number;
  readonly currency: CurrencyId;
  readonly count: number;
  /** The first occurrence's chaos: every member of a group converts to the same number. */
  readonly chaos: number;
};

type Group = { amount: number; currency: CurrencyId; count: number; chaos: number };

/**
 * Groups by exact `(amount, currency)` and picks the highest count, then the lower chaos, then the first
 * seen (`src/Ladder/Summarise.cs:162-196`). Null below a count of 2 or under `MIN_COMPARABLES` kept asks.
 */
export const modeOf = (kept: readonly ModeAsk[]): Mode | null => {
  if (kept.length < MIN_COMPARABLES) {
    return null;
  }
  // A number's string form is its shortest round-trip text, so equal doubles share a key.
  const groups = new Map<string, Group>();
  for (const ask of kept) {
    const key = `${String(ask.amount)} ${ask.currency}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { amount: ask.amount, currency: ask.currency, count: 1, chaos: ask.chaos });
    } else {
      group.count += 1;
    }
  }
  let top: Group | null = null;
  for (const group of groups.values()) {
    if (
      top === null ||
      group.count > top.count ||
      (group.count === top.count && group.chaos < top.chaos)
    ) {
      top = group;
    }
  }
  return top !== null && top.count >= 2 ? { ...top } : null;
};
