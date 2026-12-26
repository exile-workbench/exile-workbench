// How alike two texts are, 0 to 100 (S39 R9), as the probe's `rapidfuzz` scored them: ratio, partialRatio. Insertions and deletions only, so a swapped letter costs two: a plain Levenshtein score is higher and its threshold is not 85.

/** The length of the longest common subsequence of `a` and `b`. */
const commonLength = (a: string, b: string): number => {
  const row = new Uint16Array(b.length + 1);
  for (let i = 0; i < a.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j] ?? 0;
      row[j] = a[i] === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1] ?? 0);
      diagonal = above;
    }
  }
  return row[b.length] ?? 0;
};

export const ratio = (a: string, b: string): number => {
  const letters = a.length + b.length;
  return letters === 0 ? 100 : (200 * commonLength(a, b)) / letters;
};

/** The best `ratio` of `part` with any stretch of `text` up to its length, the cut stretches at both ends included. */
const bestWindow = (part: string, text: string): number => {
  let best = 0;
  for (let end = 1; end < text.length + part.length; end += 1) {
    best = Math.max(best, ratio(part, text.slice(Math.max(0, end - part.length), end)));
  }
  return best;
};

/** The shorter text against every stretch of the longer one; texts of one length are tried both ways. */
export const partialRatio = (a: string, b: string): number => {
  if (a.length === b.length) {
    return Math.max(bestWindow(a, b), bestWindow(b, a));
  }
  return a.length < b.length ? bestWindow(a, b) : bestWindow(b, a);
};
