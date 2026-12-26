// What the sellers of too few similar items ask, as one line (S20 R34): words only, never a price of the card. Pure: no Vue.
import type { PriceAnswer, ShownUnit } from '@exile-workbench/contracts';
import { priceAmount } from '@exile-workbench/contracts/number-text';

/** An ask as its seller typed it, its digits not grouped: a comma in this line parts two asks. */
const amountText = (amount: number): string => priceAmount(amount).replaceAll(',', '');

type FewAsks = NonNullable<PriceAnswer['fewAsks']>;
type UnitName = (unit: ShownUnit) => string;

/** The currencies the card has its own word for. */
const UNITS = ['exalted', 'chaos', 'divine'] as const satisfies readonly ShownUnit[];

/** The card's word for a currency, else its item name, else its trade tag. */
const wordFor = ({ currency, name }: FewAsks[number], unitName: UnitName): string => {
  const unit = UNITS.find((known) => known === currency);
  return unit === undefined ? (name ?? currency) : unitName(unit);
};

/** `they ask 22 exalted, 2, 2 and 2 chaos`: neighbours of one currency share its word. */
export const fewAsksLine = (asks: FewAsks, unitName: UnitName): string => {
  const words = asks.map((ask, i) =>
    asks[i + 1]?.currency === ask.currency
      ? amountText(ask.amount)
      : `${amountText(ask.amount)} ${wordFor(ask, unitName)}`,
  );
  return `they ask ${new Intl.ListFormat('en-GB').format(words)}`;
};
