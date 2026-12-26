// The words of an age, a source and a day count (S21 R23): pure, English, no clock time (R34).

const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * HOUR_MINUTES;
const LAST_HOUR_MINUTES = 2 * DAY_MINUTES;

/** `<m> min` under an hour, `<h> h` up to 48 hours, `<d> days` above. */
export const ageText = (ageMinutes: number): string => {
  if (ageMinutes < HOUR_MINUTES) {
    return `${String(ageMinutes)} min`;
  }
  return ageMinutes <= LAST_HOUR_MINUTES
    ? `${String(Math.floor(ageMinutes / HOUR_MINUTES))} h`
    : `${String(Math.floor(ageMinutes / DAY_MINUTES))} days`;
};

const SOURCES: Readonly<Record<string, string>> = {
  panel: 'price window',
  quick: 'quick widget',
  overlay: 'overlay',
  'market-watch': 'background price watch',
} as const;

/** The check a cached answer repeats, by its stored origin; an unknown or absent one is `another check` (Q5). */
export const sourceText = (cachedFrom: string | undefined): string =>
  (cachedFrom === undefined ? undefined : SOURCES[cachedFrom]) ?? 'another check';

/** A day count rounded half away from zero. */
export const daysOf = (days: number): number => Math.sign(days) * Math.round(Math.abs(days));

/** `<n> <word>` with the word's plural from 2 on and at 0. */
export const countText = (n: number, word: string): string =>
  `${String(n)} ${word}${n === 1 ? '' : 's'}`;
