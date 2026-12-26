// @layer unit. S39 R9, R10, AC3: the folding, the score against values `rapidfuzz` gave, the acceptance rule, and the property that a name missing from the data is never answered with another one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createNameIndex, foldName, isAccepted, type NameMatch } from './name-index.ts';
import { partialRatio, ratio } from './similarity.ts';
import { isSameWords } from './words.ts';
import { poe1Names, poe2Names, record } from './vision.testkit.ts';

const SETS = [
  ['poe1', poe1Names()],
  ['poe2', poe2Names()],
] as const;

const acceptedName = (match: NameMatch | null): string | null =>
  match !== null && isAccepted(match) ? (match.entry.names[0]?.name ?? null) : null;

/** One misread letter at `at`: dropped, doubled or swapped for a letter no name holds. */
const misread = (text: string, at: number, how: 'drop' | 'double' | 'swap'): string => {
  const letter = { drop: '', double: `${text[at] ?? ''}${text[at] ?? ''}`, swap: 'q' }[how];
  return `${text.slice(0, at)}${letter}${text.slice(at + 1)}`;
};

describe('foldName', () => {
  it('keeps letters and digits in lower case, folds accents and reads 0 as o, 1 and l as i', () => {
    expect(foldName("  Mjölner's 1O0 Staff ")).toBe('mjoinersioostaff');
  });
});

describe('a tier the reader wrote with other marks', () => {
  const index = createNameIndex(['I', 'II', 'III'].map((tier) => record(`Armour Break ${tier}`)));

  it.each([
    ['Armour Break [II', 'Armour Break III'],
    ['Armour Break I|', 'Armour Break II'],
    ['Armour Break I]I', 'Armour Break III'],
    ['Armour Break Il', 'Armour Break II'],
    ['Armour Break !II', null],
    ['Armour Break II/', null],
    ['Armour Break H', null],
    ['Armour Break II ;', 'Armour Break II'],
  ])('%s is %s, never another tier', (read, name) => {
    expect(acceptedName(index.best(read))).toBe(name);
  });
});

describe('ratio and partialRatio', () => {
  it('score as rapidfuzz fuzz.ratio: a swapped letter costs two', () => {
    expect(ratio('orboffusing', 'orboffusing')).toBe(100);
    expect(ratio('bloodplay', 'replicabloodplay')).toBeCloseTo(72, 5);
    expect(ratio('wardrune', 'mindrune')).toBe(62.5);
  });

  it('finds the shorter text inside the longer one, cut at either end too', () => {
    expect(partialRatio('stacksize', 'stacksize2o2o')).toBe(100);
    expect(partialRatio('stacksize', 'xxtacksize')).toBeCloseTo((200 * 8) / 17, 5);
    expect(partialRatio('stacksize', 'curiodisplay')).toBeLessThan(80);
  });
});

describe('createNameIndex', () => {
  it('answers the nearest name, its score and its lead over the next different name, at most 21', () => {
    const index = createNameIndex([record('Ward Rune'), record('Mind Rune')]);

    expect(index.best('Ward Rune')).toMatchObject({
      entry: { key: 'wardrune' },
      score: 100,
      lead: 21,
    });
    expect(index.best('ab')).toBeNull();
    expect(index.best('Ward Orb')).toBeNull();
    expect(createNameIndex([]).best('Ward Rune')).toBeNull();
  });

  it('answers the same as scoring every name: no name is ruled out that mattered', () => {
    const names = poe2Names();
    const index = createNameIndex(names);
    fc.assert(
      fc.property(
        fc.constantFrom(...names.map(({ name }) => foldName(name))),
        fc.constantFrom(...names.map(({ name }) => foldName(name))),
        fc.nat(30),
        (left, right, cut) => {
          const text = left.slice(0, cut) + right.slice(cut);
          const scores = names.map(({ name }) => ratio(foldName(text), foldName(name)));
          const [best = 0, next = 0] = scores.toSorted((a, b) => b - a);
          const found = index.best(text);
          if (best < 85 || foldName(text).length < 3) {
            return found === null;
          }
          return found?.score === best && Math.abs(found.lead - (best - Math.max(79, next))) < 1e-9;
        },
      ),
    );
    expect(index.best('Rune of Reach')).not.toBeNull();
  });

  it('keeps the records that share a spelling in one entry, so they never compete', () => {
    const index = createNameIndex([record('Briarpatch'), record('Briarpatch', ['Wrapped Staff'])]);
    const match = index.best('Briarpatch');

    expect(match?.entry.names.map(({ kind }) => kind)).toEqual(['item', 'unique']);
    expect(acceptedName(match)).toBe('Briarpatch');
  });
});

describe('isAccepted', () => {
  const entry = { key: 'x', names: [], bases: new Map<string, string>() } as const;

  it.each([
    [84.9, 50, false],
    [85, 6, true],
    [85, 5.9, false],
    [98.9, 5, false],
    [99, 0, true],
  ])('a score of %d with a lead of %d is accepted: %s', (score, lead, accepted) => {
    expect(isAccepted({ entry, score, lead, sameWords: true })).toBe(accepted);
  });

  it('needs the same words under 99', () => {
    expect(isAccepted({ entry, score: 98.9, lead: 20, sameWords: false })).toBe(false);
    expect(isAccepted({ entry, score: 99, lead: 0, sameWords: false })).toBe(true);
  });
});

describe('isSameWords', () => {
  it.each([
    ['BIITERDREAM', 'Bitterdream'],
    ["ORB OF INTENTIOX'", 'Orb of Intention'],
    ["REPLICA AMBO'S CHARGE", "Replica Ambu's Charge"],
    ['Thaumaturgic FIux (LeveI l8)', 'Thaumaturgic Flux (Level 18)'],
  ])('%s is a misread %s', (read, name) => {
    expect(isSameWords(read, name)).toBe(true);
  });

  it.each([
    ['Greater Storm Rune', 'Greater Stone Rune'],
    ['Replica Bloodplay', 'Bloodplay'],
    ['Perfect Hydra', 'Imperfect Hydra'],
    ['Spar', 'Spark'],
    ['Thaumaturgic Flux (Level 19)', 'Thaumaturgic Flux (Level 18)'],
    ['Prolonged Duration I', 'Prolonged Duration II'],
  ])('%s is not %s, either way round', (a, b) => {
    const ways = [
      [a, b],
      [b, a],
    ] as const;
    expect(ways.map(([read, name]) => isSameWords(read, name))).toEqual([false, false]);
  });
});

describe('a name missing from the data (AC3)', () => {
  it.each(SETS)(
    '%s: each name, removed from the list, is refused and never answered with another one',
    (_game, names) => {
      const answered = names.flatMap(({ name }) => {
        const without = createNameIndex(names.filter((other) => other.name !== name));
        const found = acceptedName(without.best(name));
        return found === null ? [] : [`${name} -> ${found}`];
      });

      expect(names.length).toBeGreaterThan(15);
      expect(answered).toEqual([]);
    },
  );

  it.each(SETS)(
    '%s: a name read with one wrong letter is that name or a refusal',
    (_game, names) => {
      const index = createNameIndex(names);
      fc.assert(
        fc.property(
          fc.constantFrom(...names.map(({ name }) => name)),
          fc.nat(40),
          fc.constantFrom('drop', 'double', 'swap'),
          (name, at, how) =>
            [name, null].includes(acceptedName(index.best(misread(name, at % name.length, how)))),
        ),
      );
      expect(names.map(({ name }) => acceptedName(index.best(name)))).toEqual(
        names.map(({ name }) => name),
      );
    },
  );
});
