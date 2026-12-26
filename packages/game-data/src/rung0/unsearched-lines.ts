// The lines of a copy its price does not read (S19 R7, D18), one collector for a trial coin's search and an exchange
// price: every modifier line by its header's kind, and the lines `typeOf` names: unsearchedLines, plainLineType.
import type { UnknownModifier } from './refusals.ts';

// EE2's English client strings.
export const MODIFIER_HEADER = '{ ';
export const AREA_LEVEL = 'Area Level: ';
const STATES: readonly string[] = ['Corrupted', 'Twice Corrupted'] as const;
// A gem's level past its first, its quality and its sockets: the gem a price names has none of them.
const GEM_PROPERTY = /^(?:Quality: |Sockets: |Level: (?!1(?!\d)))/u;

type Sections = readonly (readonly string[])[];
/** The type a line outside a modifier is named with, null for a line the price reads or that sets nothing apart. */
type TypeOf = (text: string, section: readonly string[]) => string | null;

export const unsearchedLines = (sections: Sections, typeOf: TypeOf): UnknownModifier[] =>
  sections.flatMap((section) => {
    const lines: UnknownModifier[] = [];
    let modifier: string | null = null;
    for (const text of section) {
      if (text.startsWith(MODIFIER_HEADER)) {
        modifier = text.includes('Implicit Modifier') ? 'implicit' : 'explicit';
        continue;
      }
      const type = modifier ?? typeOf(text, section);
      if (type !== null) {
        lines.push({ type, text });
      }
    }
    return lines;
  });

/** What sets a copy apart from the plain item an exchange price is of: an area level, a state, a gem's own numbers. */
export const plainLineType =
  (rarity: string | undefined): TypeOf =>
  (text) => {
    if (STATES.includes(text)) {
      return 'state';
    }
    const isProperty = text.startsWith(AREA_LEVEL) || (rarity === 'Gem' && GEM_PROPERTY.test(text));
    return isProperty ? 'property' : null;
  };
