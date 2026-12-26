// The modifier lines of a copied PoE2 waystone (S40 R29), as the game wrote them: modifierLinesOf.
import { isMark } from '@exile-workbench/pob';

const RULE = /^-{8}\r?$/mu;
const ITEM_LEVEL = 'Item Level: ';
/** The one property that is a danger: no modifier line says it. The others are loot, or the map's own frame. */
const EFFECTIVENESS = /^Monster Effectiveness: (?!-)/u;
/** What stands under the item level beside the modifiers and the item's states. */
const NO_MODIFIER = [
  /^\{ .* \}$/u,
  /^\(.*\)$/u,
  /^Note: /u,
  /^Can be used in a Map Device/u,
] as const;

/** Null for an unidentified one. A line it does not know stays: the measurement calls it not measured, never safe. */
export const modifierLinesOf = (itemText: string): readonly string[] | null => {
  const sections = itemText.split(RULE).map((section) =>
    section
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  );
  if (sections.some((lines) => lines.includes('Unidentified'))) {
    return null;
  }
  // Without the line only the plate is known to be none.
  const level = sections.findIndex((lines) => lines.some((line) => line.startsWith(ITEM_LEVEL)));
  const from = Math.max(level, 0);
  const dangers = sections.slice(0, from).flat();
  const under = sections.slice(from + 1).flat();
  return [
    ...dangers.filter((line) => EFFECTIVENESS.test(line)),
    ...under.filter((line) => !isMark(line) && !NO_MODIFIER.some((pattern) => pattern.test(line))),
  ];
};
