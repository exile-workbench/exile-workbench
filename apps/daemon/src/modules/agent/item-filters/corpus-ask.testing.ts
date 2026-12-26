// S34 R24: the door's ask for a corpus copy, as the old PoB client sends one (each modifier line under its header's kind, rolls
// without ranges): askOf, withoutRanges. Read by the item filters route test.
import type { AgentItemFiltersRequest, AgentItemKind } from '@exile-workbench/contracts';
/** A roll's tier range (`91(90-104)`): an exported line, as the old PoB client sends it, carries none. */
export const withoutRanges = (text: string): string => text.replace(/\(-?[\d.]+--?[\d.]+\)/gu, '');

const KIND_OF_HEADER = [
  [/^\{ Implicit Modifier/u, 'implicit'],
  [/^\{ Master Crafted /u, 'crafted'],
  [/^\{ Fractured /u, 'fractured'],
  [/^\{ Desecrated /u, 'desecrated'],
  [/^\{ (?:Prefix|Suffix|Unique) Modifier/u, 'explicit'],
] as const satisfies readonly (readonly [RegExp, AgentItemKind])[];

/** The door's ask for a corpus copy: its base, and each modifier line under its header's kind, rolls without ranges. */
/** A copy's line ending the door writes itself, by kind. */
const ENDING = / \((?:implicit|fractured|crafted)\)$/u;

const ENCHANT = ' (enchant)';

type Step = {
  readonly kind: AgentItemKind | null;
  readonly mod: readonly [AgentItemKind, string] | null;
};

/** One copy line: a header opens its kind, an enchant line is a mod of its own, a section or bare header closes. */
const stepOf = (line: string, kind: AgentItemKind | null): Step => {
  const header = KIND_OF_HEADER.find(([pattern]) => pattern.test(line));
  if (header !== undefined) {
    return { kind: header[1], mod: null };
  }
  if (line.endsWith(ENCHANT)) {
    return { kind, mod: ['enchant', line.slice(0, -ENCHANT.length)] };
  }
  const closes = line.startsWith('{') || line === '--------';
  return {
    kind: closes ? null : kind,
    mod: kind === null || closes || line.startsWith('(') ? null : [kind, line],
  };
};

export const askOf = (itemText: string, game: 'poe1' | 'poe2'): AgentItemFiltersRequest => {
  const lines = itemText.split(/\r?\n/u);
  const mods: Partial<Record<AgentItemKind, string[][]>> = {};
  let kind: AgentItemKind | null = null;
  for (const line of lines.slice(4)) {
    const step = stepOf(line, kind);
    kind = step.kind;
    if (step.mod !== null) {
      const [of, text] = step.mod;
      mods[of] = [...(mods[of] ?? []), [withoutRanges(text).replace(ENDING, '')]];
    }
  }
  return { game, rarity: 'rare', baseType: lines[3] ?? '', mods, purpose: 'price_build' };
};
