// The buttons of an unidentified unique (S6 R49): each unique it can be with poe.ninja's price of it, in the answer's
// order (dearest first), then the ones with no price. Pure: no Vue.
import type { PriceAnswer, ShownUnit } from '@exile-workbench/contracts';
import { priceAmount } from '@exile-workbench/contracts/number-text';

type Candidate = {
  readonly name: string;
  /** `[from |about ]<amount> <unit>`, null when poe.ninja has no line of it. */
  readonly price: string | null;
};

/** One price for copies whose lines differ is no floor, so `about` stands before `from`. */
const markOf = ({
  from,
  linesVary,
}: {
  readonly from?: true;
  readonly linesVary?: true;
}): string => {
  if (linesVary === true) {
    return 'about ';
  }
  return from === true ? 'from ' : '';
};

export const candidatesOf = (
  answer: Pick<PriceAnswer, 'uniqueCandidates' | 'candidatePrices'> | null,
  unitName: (unit: ShownUnit) => string,
): readonly Candidate[] => {
  const prices = answer?.candidatePrices ?? [];
  const priced = new Set(prices.map(({ name }) => name));
  return [
    ...prices.map(({ name, amount, unit, ...marks }) => ({
      name,
      price: `${markOf(marks)}${priceAmount(amount)} ${unitName(unit)}`,
    })),
    ...(answer?.uniqueCandidates ?? [])
      .filter((name) => !priced.has(name))
      .map((name) => ({ name, price: null })),
  ];
};
