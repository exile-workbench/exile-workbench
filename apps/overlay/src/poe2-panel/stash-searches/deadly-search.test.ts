// @layer unit. S6 R53, AC55: the deadly search of a build: which modifiers it holds, that it lights their waystones and no other by the search's rules, that it fits the box, and what it says of all it leaves out.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { WaystoneDangersSchema, type WaystoneDangers } from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import { buildSearchesOf, readySideOf } from './deadly-search.ts';
import { searchMatches } from './game-search.testkit.ts';
import {
  DEADLY_SEARCH,
  NO_DEADLY_SEARCH,
  SEARCH_BOX_LENGTH,
  WAYSTONE_SEARCHES,
} from './searches.ts';

type Ok = Extract<WaystoneDangers, { status: 'ok' }>;

/** What the daemon measured on the user's level 65 Stormweaver on 24.12.2026. */
const stormweaver = (): Ok => {
  const text = readFixture('apps/overlay/test/fixtures/waystone-dangers-stormweaver.json');
  const read = parseJson(text, WaystoneDangersSchema, 'WaystoneDangers');
  if (!read.ok || read.value.status !== 'ok') {
    throw new Error('the measured dangers do not parse');
  }
  return read.value;
};

const NOW = Date.parse('2026-12-23T19:00:00.000Z');

const deadlySearchOf = (dangers: WaystoneDangers, nowMs: number) =>
  buildSearchesOf(dangers, nowMs).deadly;

/** The same build with `hitsLostPct` as `loss` has it. */
const losing = (loss: (hitsLostPct: number, at: number) => number): Ok => {
  const dangers = stormweaver();
  return {
    ...dangers,
    modifiers: dangers.modifiers.map((one, at) => ({
      ...one,
      hitsLostPct: loss(one.hitsLostPct, at),
    })),
  };
};

const waystone = (line: string): string =>
  `Item Class: Waystones\nRarity: Rare\nTranquil Progression\nWaystone (Tier 15)\n${line}`;

/** The modifiers of `dangers` whose waystone the search lights. */
const lit = (dangers: Ok, query: string): string[] =>
  dangers.modifiers.map(({ line }) => line).filter((line) => searchMatches(query, waystone(line)));

describe('the deadly search of a build', () => {
  it('holds the modifiers from 25 % up and tells the build and what has no figure', () => {
    expect(deadlySearchOf(stormweaver(), NOW)).toEqual({
      name: 'Deadly for your build',
      text: String.raw`"Waystone \(Tier" "Damage as Extra Chaos"`,
      notes: [
        'Stormweaver, Ember Fusillade, level 65',
        '1 modifier costs 25% of its hits or more',
        '25 dangers are not measured',
        '3 curses are measured at their lowest level',
      ],
    });
  });

  it('lights the waystones of its modifiers and no other, and no other item with their words', () => {
    // From 11.8 % on it is the ten worst of the build.
    const dangers = losing((hitsLostPct) => (hitsLostPct > 11 ? hitsLostPct + 20 : 0));
    const { text } = deadlySearchOf(
      { ...dangers, modifiers: dangers.modifiers.filter((_, at) => at < 7) },
      NOW,
    );
    const worst = dangers.modifiers.slice(0, 6).map(({ line }) => line);

    expect(lit(dangers, text)).toEqual(worst);
    expect(searchMatches(text, 'Item Class: Rings\nMonsters deal 9% of Damage as Extra Cold')).toBe(
      false,
    );
  });

  it('begins at 25 % as the mark on the Caps Lock window does', () => {
    const at = (hitsLostPct: number) =>
      deadlySearchOf(
        losing((_, place) => (place === 0 ? hitsLostPct : 0)),
        NOW,
      ).name;

    expect([at(24.9), at(25)]).toEqual(['Deadly mods: avoid', 'Deadly for your build']);
  });

  it('takes the worst first into the box and says how many did not fit', () => {
    const { text, notes } = deadlySearchOf(
      losing((_, at) => 30 + at),
      NOW,
    );
    const all = stormweaver().modifiers.map(({ search }) => search);
    const terms = /^"Waystone \\\(Tier" "(?<terms>.*)"$/u.exec(text)?.groups?.['terms']?.split('|');
    const taken = terms?.length ?? 0;

    expect(text.length).toBeLessThanOrEqual(SEARCH_BOX_LENGTH);
    expect(taken).toBeGreaterThan(8);
    // The loss grows down the list, so the last ones are the worst.
    expect(terms).toEqual(all.toReversed().slice(0, taken));
    expect(`${text}|${all.toReversed()[taken] ?? ''}`.length).toBeGreaterThan(SEARCH_BOX_LENGTH);
    expect(notes).toContain(`${String(taken)} modifiers cost 25% of its hits or more`);
    expect(notes).toContain(`${String(all.length - taken)} more did not fit the search box`);
  });

  it('says that the build is an old import', () => {
    expect(deadlySearchOf(stormweaver(), NOW + 3 * 86_400_000).notes[0]).toBe(
      'Stormweaver, Ember Fusillade, level 65, old build, imported 3 d ago',
    );
  });

  it('S40 R31: names the held build while another character, the one he plays, is measured', () => {
    const { build, ...dangers } = stormweaver();
    const [who] = deadlySearchOf(
      { ...dangers, build: { ...build, refresh: 'another' } },
      NOW,
    ).notes;
    expect(who).toMatch(
      /^Stormweaver, Ember Fusillade, level 65, imported .* ago, the character you play is being measured$/u,
    );
  });

  it.each<{ readonly dangers: WaystoneDangers; readonly notes: readonly string[] }>([
    {
      dangers: losing(() => 0),
      notes: [
        'Fixed list: no measured modifier costs your build 25%',
        '25 dangers are not measured',
        // Elemental Weakness costs a build far over its caps nothing at level 1, and more at a higher one.
        '3 curses are measured at their lowest level',
      ],
    },
    {
      dangers: { status: 'measuring', done: 8, all: 19 },
      notes: ['Fixed list until your build is measured, 8 of 19'],
    },
    {
      dangers: { status: 'no-build' },
      notes: ['Fixed list. Load your PoE2 character for your own.'],
    },
    {
      dangers: { status: 'failed' },
      notes: ['Fixed list. Your build could not be measured.'],
    },
  ])('is the fixed list under its own name with the reason: $notes.0', ({ dangers, notes }) => {
    expect(buildSearchesOf(dangers, NOW)).toEqual({
      deadly: { ...DEADLY_SEARCH, notes },
      safe: { ...NO_DEADLY_SEARCH, notes },
    });
  });

  it('take the place of the two ready entries alone, never of one he renamed or edited', () => {
    expect(WAYSTONE_SEARCHES.filter((entry) => readySideOf(entry) !== null)).toEqual([
      DEADLY_SEARCH,
      NO_DEADLY_SEARCH,
    ]);
    expect(
      [DEADLY_SEARCH, NO_DEADLY_SEARCH]
        .flatMap((entry) => [
          { ...entry, name: 'Mine' },
          { ...entry, text: 'Chaos' },
        ])
        .map(readySideOf),
    ).toEqual([null, null, null, null]);
  });
});

describe('the search without the deadly modifiers of a build', () => {
  it('holds the same modifiers, so no waystone is lit by both and each by one', () => {
    const dangers = losing((hitsLostPct) => (hitsLostPct > 18 ? hitsLostPct + 20 : 0));
    const { deadly, safe } = buildSearchesOf(dangers, NOW);
    const all = dangers.modifiers.map(({ line }) => line);

    expect(lit(dangers, deadly.text)).toHaveLength(4);
    expect(lit(dangers, safe.text)).toEqual(
      all.filter((line) => !lit(dangers, deadly.text).includes(line)),
    );
    expect(searchMatches(safe.text, waystone('Unidentified'))).toBe(false);
    expect(safe).toMatchObject({
      name: 'No deadly mods for your build',
      notes: [
        'Stormweaver, Ember Fusillade, level 65',
        'Without the 4 modifiers that cost 25% of its hits or more',
        '25 dangers are not measured',
        '2 curses are measured at their lowest level',
      ],
    });
  });

  it('is the fixed list under its own name with the reason once one modifier does not fit', () => {
    const { safe } = buildSearchesOf(
      losing((_, at) => 30 + at),
      NOW,
    );

    expect(safe).toEqual({
      ...NO_DEADLY_SEARCH,
      notes: ['Fixed list: the 19 modifiers deadly for your build do not fit the search box'],
    });
  });
});
