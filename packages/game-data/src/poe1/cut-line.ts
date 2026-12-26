// Whether a line APT did not read is the start of one it knows, so the copy was cut inside it (S23 R37): cutLines. Cut means
// inside a word: PoE1 has whole modifiers that are the first words of a longer one ("Your Fire Damage can Shock"), and a line
// that starts no known text is a modifier APT has no record of. A copy ending on either is taken as whole.
import { z } from 'zod';
import type { AptCore } from '../apt/core.ts';

const StatSchema = z.looseObject({ matchers: z.array(z.looseObject({ string: z.string() })) });
/** A rolled number with its sign and its range, the range of a cut line unclosed: `+45(42-4`. */
const NUMBER = /[+-]?(?:#|\d+(?:\.\d+)?)(?:\([^)]*\)?)?/gu;

const shapeOf = (line: string): string => line.replaceAll(NUMBER, '#');

const startsKnownLine = (core: Pick<AptCore, 'statsWith'>, line: string): boolean => {
  const cut = shapeOf(line);
  // The words after the last number stand in the stats table as they are: it is asked for those rows alone.
  const words = JSON.stringify(cut.slice(cut.lastIndexOf('#') + 1)).slice(1, -1);
  return core.statsWith(words).some((row) => {
    const stat = StatSchema.safeParse(row);
    return (
      stat.success &&
      stat.data.matchers
        .flatMap((matcher) => matcher.string.split('\n'))
        .map(shapeOf)
        .some((known) => known.startsWith(cut) && /^\S/u.test(known.slice(cut.length)))
    );
  });
};

/** Of the lines APT did not read, those a known line starts with. */
export const cutLines = (
  core: Pick<AptCore, 'statsWith'>,
  unread: readonly string[],
): readonly string[] => unread.filter((line) => startsKnownLine(core, line));
