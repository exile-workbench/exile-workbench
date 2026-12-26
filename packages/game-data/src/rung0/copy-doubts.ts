// What a copy's own text says against its price (S23 R37): it is the other game's item, or it ends before the item does.
// Both games' rung 0 name it and the price check marks the price partial, so it is never put on the clipboard: copyDoubts.
import type { PricingInput } from '@exile-workbench/pricing';
import type { PartialLines } from './refusals.ts';
import { rung0Hash } from './rung0-hash.ts';

type Game = 'poe1' | 'poe2';

/** The requirements as the OTHER game writes them: PoE1 opens a section `Requirements:`, PoE2 has one line `Requires: ...`. */
const OTHER_GAME: Readonly<Record<Game, { readonly line: RegExp; readonly name: string }>> = {
  poe1: { line: /^Requires: /mu, name: 'Path of Exile 2' },
  poe2: { line: /^Requirements:\s*$/mu, name: 'Path of Exile 1' },
} as const;

const SECTION = '--------';
const CUT = 'The copy of this item ends early, so its price may be wrong: check the item again.';
const ODD_END =
  'The last line of this copy could not be read, so the copy may be cut short: check the item again.';

/** A copy ends with a line of the item, never with a section line or a modifier's heading. */
const endDoubt = (itemText: string, cut: readonly string[]): string[] => {
  const last = itemText.trimEnd().split(/\r?\n/u).at(-1)?.trim() ?? '';
  if (last === SECTION || last.startsWith('{')) {
    return [CUT];
  }
  return cut.includes(last) ? [ODD_END] : [];
};

/**
 * One sentence per doubt, none for a whole copy of `game`; `cut` are the lines its parser knows only the start of.
 * A copy cut exactly between two modifiers cannot be told, nor the game of a copy with no requirements.
 */
export const copyDoubts = (itemText: string, game: Game, cut: readonly string[] = []): string[] => {
  const other = OTHER_GAME[game];
  return [
    ...(other.line.test(itemText)
      ? [`This looks like a ${other.name} item, so the price may be wrong.`]
      : []),
    ...endDoubt(itemText, cut),
  ];
};

type Built =
  | {
      readonly kind: 'input';
      readonly input: PricingInput;
      readonly rung0Hash: string;
      readonly warnings: string[];
      readonly partial?: PartialLines;
    }
  | { readonly kind: 'unique-candidates' };

/**
 * A built price input with its copy's doubts named first; a caller that takes a partial price gets one, hashed apart from a
 * whole copy's. Unique candidates carry no price, the pick after them is doubted.
 */
export const withDoubts = <T extends Built>(
  built: T,
  doubts: readonly string[],
  allowPartial: true | undefined,
): T => {
  if (built.kind !== 'input' || doubts.length === 0) {
    return built;
  }
  const warnings = [...doubts, ...built.warnings];
  if (allowPartial !== true) {
    return { ...built, warnings };
  }
  const left = [...doubts, ...(built.partial?.warnings ?? [])];
  return {
    ...built,
    warnings,
    rung0Hash: rung0Hash(built.input, left),
    partial: { warnings: left, refused: left.join('; ') },
  };
};
