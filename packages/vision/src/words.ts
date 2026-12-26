// Whether two texts are the same words (S39 R9): a name missing from the data stands a word away from its neighbour, a misread one a letter away in some word: foldText, isSameWords.

/** A shorter word is noise beside the name, or `of`; a numeral says everything. */
const MIN_WORD = 3;
/**
 * From this length one letter may be another one. The misreads the archive's right answers rest on are all of that kind
 * (`Biiterdream`, `Intentiox`, `Ambo's`); a letter more or less is another name (`Spar`, `Spark`; `Perfect`, `Imperfect`).
 */
const MIN_MISREAD = 5;

/** A mark in a tier may be a stroke of it: `!II`, `II/`. Which tier it is nobody can tell, so it becomes a word no name has. */
const withoutDoubt = (word: string): string => {
  const tier = word.replace(/[!/\\{}]/g, '');
  return tier !== word && /^[ivx]+$/.test(tier) ? 'q' : word;
};

/** R9: lower case, accents folded, `0` read as `o`, `1`, `l` and the strokes `[`, `]`, `|` as `i`; the other marks between the words stay, but for a doubted tier. */
export const foldText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ'’]/g, '')
    .replaceAll('0', 'o')
    .replace(/[1l[\]|]/g, 'i')
    .split(' ')
    .map(withoutDoubt)
    .join(' ');

const wordsOf = (text: string): readonly string[] =>
  foldText(text)
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');

/** `(Level 19)`, `Duration II`: another one is another item. */
const isNumeral = (word: string): boolean => /^(?:[ivx]+|[io2-9]+)$/.test(word);

const isMisreadOf = (word: string, other: string): boolean => {
  if (word === other) {
    return true;
  }
  const wrong = Array.from(word).filter((letter, at) => letter !== other.charAt(at)).length;
  return word.length >= MIN_MISREAD && word.length === other.length && wrong === 1;
};

const isFound = (word: string, others: readonly string[]): boolean => {
  if (isNumeral(word)) {
    return others.includes(word);
  }
  return word.length < MIN_WORD || others.some((other) => isMisreadOf(word, other));
};

/** Every word and numeral of each text has its counterpart in the other one. */
export const isSameWords = (a: string, b: string): boolean => {
  const left = wordsOf(a);
  const right = wordsOf(b);
  return left.every((word) => isFound(word, right)) && right.every((word) => isFound(word, left));
};
