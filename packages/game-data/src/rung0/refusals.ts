// The refusals before the route (S6 R15): the text's size and copy mode, EE2's parse error or a line it did not read, and the unmapped lines with the one warning that names every line let through: refuseText, lineNotReadAt, lineNotRead, ignoredLines, unmappedLines.
import type { Result } from '@exile-workbench/contracts';

/** A refusal of buildInput (X36): the reason and its text. */
export type ItemRefusal = {
  readonly reason:
    | 'not-advanced'
    | 'not-ported'
    | 'not-tradeable'
    | 'line-not-read'
    | 'unmapped-lines'
    | 'no-trade-id'
    | 'unidentified-rare'
    | 'bad-request';
  readonly error: string;
};

/** A trade listing's refusal (S12b R26): the price routes' reason, and the cause the user can act on where it says more. */
export type ListingRefusal = ItemRefusal & {
  readonly cause?:
    /** The row cannot be written as an item text: a member or a line it carries is not known. */
    'unreadable-listing' | 'unrevealed-modifier';
};

const MAX_BYTES = 1_048_576;
const NOT_ADVANCED = 'itemText must be Advanced Mod Descriptions (Ctrl+Alt+C)';
// An advanced copy carries a `{ ` header naming one of these; a qualifier may stand before it (`{ Desecrated Prefix Modifier`).
const ADVANCED_MARKERS = [
  'Prefix Modifier',
  'Suffix Modifier',
  'Implicit Modifier',
  'Unique Modifier',
  'Crafted',
] as const;
// A copy whose answer no modifier decides reads the same in both copy modes: an exchange record, a kind the
// nameplate refuses (currency, gem, divination card, quest) and a normal base (old door IsPoe2CopyAnyMode, IsPoe2NormalCopy).
const ANY_MODE_RARITIES = [
  'Rarity: Currency',
  'Rarity: Gem',
  'Rarity: Divination Card',
  'Rarity: Quest',
  'Rarity: Normal',
] as const;
// An unidentified copy hides its mods, so a base with no implicit carries no header in either mode.
const UNIDENTIFIED = /^Unidentified( \(Tier [^)]*\))?$/;

// EE2's ModifierType values of a rune, an added rune and a granted skill.
const isRune = (type: string): boolean => type === 'rune' || type === 'added-rune';
const SKILL_TYPE = 'skill';

const linesOf = (text: string): string[] => text.split(/\r?\n/);

const isAdvanced = (lines: readonly string[]): boolean =>
  lines.some((l) => l.startsWith('{ ') && ADVANCED_MARKERS.some((m) => l.includes(m)));

const isAnyModeCopy = (lines: readonly string[]): boolean =>
  ANY_MODE_RARITIES.some((r) => r === lines[1]) || lines.some((l) => UNIDENTIFIED.test(l));

/** The size and copy-mode refusals, before any parse: empty or over 1048576 UTF-8 bytes is bad-request, a plain copy not-advanced. */
export const refuseText = (itemText: string): ItemRefusal | null => {
  if (itemText.length === 0) {
    return { reason: 'bad-request', error: 'itemText is empty' };
  }
  if (new TextEncoder().encode(itemText).length > MAX_BYTES) {
    return { reason: 'bad-request', error: `itemText is over ${String(MAX_BYTES)} bytes` };
  }
  const lines = linesOf(itemText);
  return isAdvanced(lines) || isAnyModeCopy(lines)
    ? null
    : { reason: 'not-advanced', error: NOT_ADVANCED };
};

/** The nameplate line EE2's findInDatabase looks up: an identified unique's name, else the base line (the name when there is none). */
const lookedUpLine = (lines: readonly string[]): string | undefined => {
  const plateEnd = lines.indexOf('--------');
  const plate = plateEnd === -1 ? lines.filter((l) => l !== '') : lines.slice(0, plateEnd);
  const identifiedUnique =
    lines[1] === 'Rarity: Unique' && !lines.some((l) => UNIDENTIFIED.test(l));
  return identifiedUnique ? plate[2] : plate.at(-1);
};

/** line-not-read naming a line EE2 did not read: a parse error's line or a modifier section EE2 dropped. */
export const lineNotReadAt = (line: string): ItemRefusal => ({
  reason: 'line-not-read',
  error: `line not read: ${line}`,
});

/**
 * EE2's parse error as line-not-read: `item.unknown` names the line it found no record for, any other error the first
 * line (EE2 read no item). A blank line is named by the line it stands for, never as an empty name.
 */
export const lineNotRead = (itemText: string, parseError: string): ItemRefusal => {
  const lines = linesOf(itemText);
  const unknown = parseError === 'item.unknown';
  const line = unknown ? lookedUpLine(lines) : lines[0];
  const blank = unknown ? '(no base line)' : '(no first line)';
  return lineNotReadAt(line === undefined || line.trim() === '' ? blank : line);
};

/** A line EE2 read but mapped to no stat (`ParsedItem.unknownModifiers`). */
export type UnknownModifier = { readonly text: string; readonly type: string };

/** The lines named verbatim with their modifier types, in order, `; ` between: a warning's and a refusal's list. */
const namedLines = (lines: readonly UnknownModifier[]): string =>
  lines.map((u) => `${u.type} line: ${u.text}`).join('; ');

/**
 * One warning naming every line the price ignores, verbatim with its modifier type, in the copy's order and once per
 * occurrence; none for none. `; ` parts them: no line of the PoE1 or PoE2 fixture copies holds it (11.12.2026).
 */
export const ignoredLines = (lines: readonly UnknownModifier[]): string[] => {
  if (lines.length === 0) {
    return [];
  }
  const head =
    lines.length === 1
      ? '1 line is not in the search, so the price ignores it: '
      : `${String(lines.length)} lines are not in the search, so the price ignores them: `;
  return [head + namedLines(lines)];
};

/** An exact search's warnings: a stack is priced by the piece, then the lines the price ignores. */
export const exactWarnings = (
  item: { readonly stackSize?: { readonly value: number } | undefined },
  ignored: readonly UnknownModifier[],
): string[] => {
  const pieces = item.stackSize?.value ?? 1;
  const stack = pieces > 1 ? [`stack of ${String(pieces)}: the price is for one piece`] : [];
  return [...stack, ...ignoredLines(ignored)];
};

type UnmappedInput = {
  readonly unknownModifiers: readonly UnknownModifier[];
  /** A waystone: its exact search sends no mod. */
  readonly waystone: boolean;
  /** A unique resolved to its record: searched by name and base on every rung. */
  readonly resolvedUnique: boolean;
};

/**
 * A rare or magic copy whose unmapped lines leave a known line to search prices on
 * the known ones. The warnings are a resolved unique's: the one `ignoredLines` warning naming every line, which the route
 * adds once to the answer; `refused` is the unmapped-lines text the copy answered before, kept for a door that refuses.
 */
export type PartialLines = { readonly warnings: readonly string[]; readonly refused: string };

// The line types a newer client's mod arrives as; any other (a relic's `sanctum` line) is a line the trade tables never
// read, refused as before.
const PARTIAL_TYPES: readonly string[] = ['explicit', 'implicit'] as const;

/**
 * The partial outcome of a copy unmappedLines refused: the warnings of every line it leaves out of the search; null
 * when a refused line is of a type no newer client explains.
 */
export const partialLines = (
  unknownModifiers: readonly UnknownModifier[],
  refused: ItemRefusal,
): PartialLines | null => {
  const other = unknownModifiers.filter((u) => !isRune(u.type) && u.type !== SKILL_TYPE);
  if (!other.every((u) => PARTIAL_TYPES.includes(u.type))) {
    return null;
  }
  const asUnique = unmappedLines({ unknownModifiers, waystone: false, resolvedUnique: true });
  return { warnings: asUnique.ok ? asUnique.value : [], refused: refused.error };
};

/** The warnings of the lines left out of the search, or unmapped-lines naming every other line with its type. */
export const unmappedLines = ({
  unknownModifiers,
  waystone,
  resolvedUnique,
}: UnmappedInput): Result<readonly string[], ItemRefusal> => {
  const other = unknownModifiers.filter((u) => !isRune(u.type) && u.type !== SKILL_TYPE);
  // A rune, an added rune and a granted skill never refuse; a waystone's or a resolved unique's other lines neither.
  if (waystone || resolvedUnique || other.length === 0) {
    return { ok: true, value: ignoredLines(unknownModifiers) };
  }
  return {
    ok: false,
    error: { reason: 'unmapped-lines', error: `unmapped lines: ${namedLines(other)}` },
  };
};
