// guessVariant (#337, S34 R23 `variant-guessed`): which of the unique lines the rules could not tell apart the item's own
// mod text names, or null when it decides nothing (`old: Stash/StashPricer.cs` GuessVariant, the poe-ninja notes).

const LINK_TOKENS = ['5L', '6L'] as const;
/** What ends a word rather than belonging to it. */
const WORD_EDGE = ',.;:';

const tokensOf = (variant: string): readonly string[] =>
  variant === '' ? [] : variant.split(', ');

/** A variant's published mods: its tokens without the base type and the link token, neither of which is mod text. */
const modTokens = (variant: string, baseType: string): readonly string[] =>
  tokensOf(variant).filter(
    (token) =>
      token.toLowerCase() !== baseType.toLowerCase() && !LINK_TOKENS.some((link) => link === token),
  );

const trimEdges = (word: string): string => {
  let start = 0;
  let end = word.length;
  while (start < end && WORD_EDGE.includes(word.charAt(start))) {
    start += 1;
  }
  while (end > start && WORD_EDGE.includes(word.charAt(end - 1))) {
    end -= 1;
  }
  return word.slice(start, end);
};

const wordsOf = (text: string): readonly string[] =>
  text
    .split(/\s+/u)
    .map((word) => trimEdges(word).toLowerCase())
    .filter((word) => word !== '');

/** A token matches when every one of its words stands in ONE of the item's lines. */
const modMatches = (token: string, lines: readonly (readonly string[])[]): boolean => {
  const wanted = wordsOf(token);
  return wanted.length > 0 && lines.some((words) => wanted.every((word) => words.includes(word)));
};

/** `outer` names everything `inner` names and at least one more. */
const strictSuperset = (outer: readonly string[], inner: readonly string[]): boolean => {
  const names = new Set(outer.map((token) => token.toLowerCase()));
  return outer.length > inner.length && inner.every((token) => names.has(token.toLowerCase()));
};

/** The one line whose every mod token the text spells; a line with no mod token is never elected (#341). */
const soleFit = (
  mods: readonly (readonly string[])[],
  lines: readonly (readonly string[])[],
): number | null => {
  const fits = mods.flatMap((tokens, i) =>
    tokens.length > 0 && tokens.every((token) => modMatches(token, lines)) ? [i] : [],
  );
  return fits.length === 1 ? (fits[0] ?? null) : null;
};

/**
 * The line the text elects, or null: no line or two lines fit, or a line that did not fit names everything the winner names
 * and more (live tokens are abbreviations, so the winner would be the cheap subset the text could not spell).
 */
export const guessVariant = <T extends { readonly variant: string }>(
  pool: readonly T[],
  baseType: string,
  text: readonly string[],
): T | null => {
  const lines = text.filter((line) => line.trim() !== '').map(wordsOf);
  if (pool.length < 2 || lines.length === 0) {
    return null;
  }
  const mods = pool.map((line) => modTokens(line.variant, baseType));
  const winner = soleFit(mods, lines);
  const won = winner === null ? undefined : mods[winner];
  if (winner === null || won === undefined) {
    return null;
  }
  const covered = mods.some((other, i) => i !== winner && strictSuperset(other, won));
  return covered ? null : (pool[winner] ?? null);
};
