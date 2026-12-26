// S6 R15's unread line: EE2's parseClipboard drops a section no parser took without an error, so a modifier section whose removal leaves EE2's parse unchanged was not read: firstUnreadLine.

const SEPARATOR = '--------';
// EE2 runs five modifier passes and the corpus copies carry at most 4 modifier sections: a copy past 8 is refused
// on the 9th without a reparse each, which bounds the work inside the 1 MiB text cap.
const MAX_MOD_SECTIONS = 8;
// EE2's modifier-line endings (`advanced-mod-desc.ts`): a section with one is a modifier section. ` (added rune)` is
// left out: parseModifiers does not recognise it, and R15 makes a rune line a warning, never a refusal.
const MOD_ENDINGS = [
  ' (implicit)',
  ' (enchant)',
  ' (rune)',
  ' (scourge)',
  ' (desecrated)',
  ' (crafted)',
  ' (fractured)',
] as const;

/** A line naming a modifier: an advanced `{ ... }` header or a line with EE2's modifier ending. */
const isModLine = (line: string): boolean => {
  const t = line.trimEnd();
  return (t.startsWith('{') && t.endsWith('}')) || MOD_ENDINGS.some((e) => t.endsWith(e));
};

/** The copy's sections as EE2 splits them: lines on CR?LF, a final empty line dropped, split at the exact separator. */
const sectionsOf = (itemText: string): string[][] => {
  const lines = itemText.split(/\r?\n/);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  const sections: string[][] = [[]];
  for (const line of lines) {
    if (line === SEPARATOR) {
      sections.push([]);
    } else {
      sections[sections.length - 1]?.push(line);
    }
  }
  return sections;
};

// The nameplate (index 0) is never skipped, so every later kept section follows a separator.
const withoutSection = (sections: readonly string[][], skip: number): string =>
  [
    ...(sections[0] ?? []),
    ...sections.slice(1).flatMap((s, i) => (i + 1 === skip ? [] : [SEPARATOR, ...s])),
  ].join('\n');

// EE2 stamps the text it was given on the item: the one member that differs by input, not by reading.
const asCompared = (parsed: object | null): string =>
  JSON.stringify(parsed, (key, value: unknown) => (key === 'rawText' ? undefined : value));

/**
 * The first line of the first modifier section EE2 did not read, or null. `parse` answers EE2's parsed item of a
 * text or null on a parse error; the nameplate section is never dropped.
 */
export const firstUnreadLine = (
  parse: (text: string) => object | null,
  itemText: string,
  parsed: object,
): string | null => {
  const sections = sectionsOf(itemText);
  const modSections = sections.flatMap((s, i) => (i > 0 && s.some(isModLine) ? [i] : []));
  const pastCap = modSections[MAX_MOD_SECTIONS];
  const whole = asCompared(parsed);
  const unread =
    pastCap ?? modSections.find((i) => asCompared(parse(withoutSection(sections, i))) === whole);
  return unread === undefined ? null : (sections[unread]?.find((l) => l.trim() !== '') ?? null);
};
