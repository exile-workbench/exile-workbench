// @layer unit. S48 R35, D-S48-19, D-S48-21: the loaded and the seen characters as one list, and which build is whose.
import type { LoadedCharacter } from '@exile-workbench/contracts/pob';
import { describe, expect, it } from 'vitest';
import { charactersOf } from './merge.ts';
import type { SeenCharacter } from './seen.ts';

const loaded = (given: Partial<LoadedCharacter['build']> = {}): LoadedCharacter => ({
  name: 'Character1',
  code: 'eNcode',
  baseClass: 'Sorceress',
  build: { class: 'Sorceress', mainSkill: 'Spark', level: 40, loadedAtMs: 1000, ...given },
});

const seen = (given: Partial<SeenCharacter> = {}): SeenCharacter => ({
  ...{ name: 'Character1', class: 'Sorceress', level: 38, seenAtMs: 900 },
  first: { atMs: 100, level: 2, class: 'Sorceress' },
  ...given,
});

const BUILD = { code: 'eNcode', mainSkill: 'Spark', loadedAtMs: 1000 } as const;

describe('S48 R35: the characters of a game', () => {
  it('a loaded one has its build, one from the log alone has none, the last seen first', () => {
    const party = seen({
      name: 'Other1',
      class: 'Monk',
      level: 12,
      league: 'Dawn',
      seenAtMs: 2000,
    });
    expect(charactersOf([loaded({ league: 'Standard' })], [party])).toEqual([
      {
        ...{ name: 'Other1', class: 'Monk', level: 12, league: 'Dawn' },
        ...{ lastSeenAtMs: 2000, build: null },
      },
      {
        ...{ name: 'Character1', class: 'Sorceress', level: 40, league: 'Standard' },
        ...{ lastSeenAtMs: 1000, build: BUILD },
      },
    ]);
    expect(charactersOf([], [])).toEqual([]);
  });

  it('one that ascended and levelled after its load is one character, its build kept', () => {
    const later = seen({ class: 'Stormweaver', level: 41, league: 'Dawn', seenAtMs: 5000 });
    expect(charactersOf([loaded()], [later])).toEqual([
      {
        ...{ name: 'Character1', class: 'Stormweaver', level: 41, league: 'Dawn' },
        ...{ lastSeenAtMs: 5000, build: BUILD },
      },
    ]);
  });

  it('goes by the higher level when the clock was set back, and by the time between equal ones', () => {
    const before = charactersOf(
      [loaded()],
      [seen({ class: 'Stormweaver', level: 41, seenAtMs: 500 })],
    );
    expect(before).toMatchObject([{ class: 'Stormweaver', level: 41, lastSeenAtMs: 1000 }]);

    const ascended = loaded({ class: 'Stormweaver' });
    expect(charactersOf([ascended], [seen({ level: 40 })])).toMatchObject([
      { class: 'Stormweaver', level: 40 },
    ]);
  });

  it('a new character under the name of a deleted one takes no build of it, also once it outgrew it', () => {
    for (const level of [3, 90]) {
      const again = seen({
        class: 'Monk',
        level,
        seenAtMs: 9000,
        first: { atMs: 8000, level: 2, class: 'Monk' },
      });
      expect(charactersOf([loaded()], [again])).toEqual([
        { name: 'Character1', class: 'Monk', level, lastSeenAtMs: 9000, build: null },
      ]);
    }
  });

  it('a build loaded before the log first showed the character stays its own when the levels fit', () => {
    const first = { atMs: 8000, level: 41, class: 'Stormweaver' };
    expect(charactersOf([loaded()], [seen({ level: 41, seenAtMs: 8000, first })])).toMatchObject([
      { level: 41, build: BUILD },
    ]);
  });

  it('a build of another class or a higher level is of another character, though the clock was set back: the later one is shown whole', () => {
    const first = { atMs: 500, level: 2, class: 'Monk' };
    const outgrew = seen({ class: 'Invoker', level: 41, seenAtMs: 600, first });
    expect(charactersOf([loaded()], [outgrew])).toEqual([
      {
        ...{ name: 'Character1', class: 'Sorceress', level: 40, lastSeenAtMs: 1000 },
        build: BUILD,
      },
    ]);
    expect(charactersOf([loaded()], [{ ...outgrew, seenAtMs: 2000 }])).toEqual([
      { name: 'Character1', class: 'Invoker', level: 41, lastSeenAtMs: 2000, build: null },
    ]);

    const sameClass = seen({ level: 3, seenAtMs: 2000, first: { ...first, class: 'Sorceress' } });
    expect(charactersOf([loaded()], [sameClass])).toEqual([
      { name: 'Character1', class: 'Sorceress', level: 3, lastSeenAtMs: 2000, build: null },
    ]);
  });

  it('a load of a level the log has not shown yet is of the same character, a death after it too', () => {
    const own = { name: 'Character1', class: 'Sorceress', level: 40, league: 'Dawn', build: BUILD };
    expect(charactersOf([loaded()], [seen({ league: 'Dawn' })])).toEqual([
      { ...own, lastSeenAtMs: 1000 },
    ]);
    const died = seen({ league: 'Dawn', seenAtMs: 2000, levelAtMs: 900 });
    expect(charactersOf([loaded()], [died])).toEqual([{ ...own, lastSeenAtMs: 2000 }]);
  });

  it('another ascendancy than the loaded one is of another character', () => {
    const first = { atMs: 500, level: 30, class: 'Chronomancer' };
    const other = seen({ class: 'Chronomancer', level: 41, seenAtMs: 2000, first });
    expect(charactersOf([loaded({ class: 'Stormweaver' })], [other])).toMatchObject([
      { class: 'Chronomancer', build: null },
    ]);
  });
});
