// The market strip (S21 R26): the cells of `shown.market`, each label word muted. Pure: no Vue.
import type { Shown, ShownAlt, ShownUnit } from '@exile-workbench/contracts';

/** One word run of a cell: a label word is drawn muted. */
type StripPart = { readonly text: string; readonly label: boolean };

export type StripCell = {
  readonly cls: string;
  readonly parts: readonly StripPart[];
  readonly title: string | null;
};

const ASKS_TITLE =
  'what sellers ask once the few cheapest listings are gone; information only, never the headline';

const value = (n: number | string): StripPart => ({ text: String(n), label: false });
const label = (text: string): StripPart => ({ text, label: true });

/** The strip's cells in order, none when the shown block has no market. `asks`: the market asks as the card converts them (S20 R33). */
export const stripOf = (
  shown: Pick<Shown, 'unit' | 'market'>,
  unitName: (unit: ShownUnit) => string,
  asks: ShownAlt | null = null,
): readonly StripCell[] => {
  const { market } = shown;
  if (market === undefined) {
    return [];
  }
  const cell = (cls: string, parts: readonly StripPart[], title: string | null = null) => ({
    cls,
    parts,
    title,
  });
  return [
    ...(market.asks === null
      ? []
      : [
          cell(
            'ew-strip-asks',
            [
              label('market asks'),
              value(asks?.amount ?? market.asks),
              value(unitName(asks?.unit ?? shown.unit)),
            ],
            ASKS_TITLE,
          ),
        ]),
    cell('ew-strip-comparables', [
      value(market.comparables),
      label(market.comparables === 1 ? 'similar item' : 'similar items'),
    ]),
    ...(market.outliers === 0
      ? []
      : [cell('ew-strip-outliers', [value(market.outliers), label('odd prices left out')])]),
    ...(market.own === 0
      ? []
      : [cell('ew-strip-own', [value(market.own), label('of yours left out')])]),
  ];
};
