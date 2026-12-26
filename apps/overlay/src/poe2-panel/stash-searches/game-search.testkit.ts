// PoE2's stash search as `searches.ts` states its rules, for the tests: which items a text would light up. PoE1's model
// (apps/browser-ext, `gameSearchMatches`) knows neither several quoted terms nor `!`.

/** The item's text without what only the advanced copy (Alt) shows: the modifier headers, the roll ranges, the notes. */
export const visibleText = (advanced: string): string =>
  advanced
    .split(/\r?\n/u)
    .filter((line) => !/^\{ .* \}$/u.test(line))
    .map((line) => line.replaceAll(/(?<=\d)\([-\d.]+\)/gu, '').replace(/ — Unscalable Value$/u, ''))
    .join('\n');

/** Whether the search `query` lights up an item of this text: every term must hold, a `!` term where it fits no line. */
export const searchMatches = (query: string, itemText: string): boolean => {
  const terms = [...query.matchAll(/"([^"]*)"|(\S+)/gu)].map((m) => m[1] ?? m[2] ?? '');
  return (
    terms.length > 0 &&
    terms.every((term) =>
      term.startsWith('!')
        ? !new RegExp(term.slice(1), 'imu').test(itemText)
        : new RegExp(term, 'imu').test(itemText),
    )
  );
};
