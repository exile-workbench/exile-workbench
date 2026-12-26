// @layer e2e. S41 R10, R11, R15: passives taken with one fixed path and given back, the lists `passives` and `anoints`, on a real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, test } from 'vitest';
import { outputDifferences } from './corpus.testkit.ts';
import {
  askPoe1,
  askPoe2,
  askTie,
  goneOf,
  heldIn,
  measured,
  pathOf,
  refused,
  RESOLUTE_TECHNIQUE,
} from './paths.testkit.ts';

const ENGINE_MS = loadScaledMs(180_000);

const it = test
  .extend('poe2', { scope: 'file' }, askPoe2)
  .extend('poe1', { scope: 'file' }, askPoe1)
  .extend('elsewhere', { scope: 'file' }, askTie);

describe('the corpus', () => {
  it(
    'every passive case of PoE2 equals its expected file',
    ({ poe2 }) => {
      expect(poe2.corpus.wrong).toEqual([]);
      expect(poe2.corpus.cases).toBe(9);
    },
    ENGINE_MS,
  );

  it(
    'every passive, mastery and tattoo case of PoE1 equals its expected file',
    ({ poe1 }) => {
      expect(poe1.corpus.wrong).toEqual([]);
      expect(poe1.corpus.cases).toBe(15);
    },
    ENGINE_MS,
  );
});

describe('two paths of one length', () => {
  it(
    'the one with the lowest ids is taken in two processes',
    ({ poe2, elsewhere }) => {
      expect(pathOf(poe2.rowOf('tie'))).toEqual([23_382, 17_505, 28_774, 10_295]);
      expect(elsewhere.row).toEqual(poe2.rowOf('tie').row);
      expect(pathOf(elsewhere)).toEqual(pathOf(poe2.rowOf('tie')));
    },
    ENGINE_MS,
  );
});

describe('a path across an attribute passive', () => {
  it(
    'takes the attribute of the rule and names it',
    ({ poe2 }) => {
      const usual = measured(poe2.rowOf('tie'));
      const names = usual.base.facts.passives.allocated.map(({ name }) => name);
      const count = (name: string): number => names.filter((held) => held === name).length;

      expect(count('Intelligence')).toBeGreaterThan(count('Strength'));
      expect(count('Intelligence')).toBeGreaterThan(count('Dexterity'));
      expect(heldIn(usual, 23_382)?.name).toBe('Intelligence');
      expect(usual.notes.assumed).toEqual([
        'Intelligence on the attribute passives of the path: 23382',
      ]);
      const asked = measured(poe2.rowOf('asked'));
      expect(heldIn(asked, 23_382)?.name).toBe('Strength');
      expect(asked.notes.assumed).toEqual([
        'Strength on the attribute passives of the path: 23382',
      ]);
    },
    ENGINE_MS,
  );
});

describe('a passive added', () => {
  it(
    'names its path and the points, below 0 when they run out',
    ({ poe2, poe1 }) => {
      const { notes } = measured(poe2.rowOf('tie'));
      expect(notes.path?.passives.at(0)).toEqual({ id: 23_382, name: 'Intelligence' });
      expect(notes.path?.passives.at(-1)).toEqual({ id: 10_295, name: 'Overzealous' });
      expect(notes.path?.points).toBe(4);
      // Level 97: 96 and 24 of the quests, 120 of them spent before.
      expect(notes.path?.pointsSpare).toBe(-4);
      const path = measured(poe1.rowOf('levelOne')).notes.path;
      expect(path?.pointsSpare).toBe(-6 - (path?.points ?? 0));
    },
    ENGINE_MS,
  );

  it(
    'that is held already moves nothing and says so',
    ({ poe2 }) => {
      const { base, after, notes, marks } = measured(poe2.rowOf('held'));

      expect(outputDifferences(base.outputs, after.outputs)).toEqual([]);
      expect(marks).toEqual(['allocated already']);
      expect(notes.path?.points).toBe(0);
    },
    ENGINE_MS,
  );

  it(
    'that cannot be reached is refused with the reason',
    ({ poe2, poe1 }) => {
      expect(refused(poe2.rowOf('locked'))).toEqual({
        code: 'does-not-fit',
        message: 'Forbidden Path is locked: it needs The Unseen Path first',
        names: ['The Unseen Path'],
      });
      expect(refused(poe1.rowOf('noPath'))).toEqual({
        code: 'does-not-fit',
        message: 'PoB finds no path to Way of the Warrior',
      });
      expect(refused(poe2.rowOf('otherAscendancy')).message).toBe(
        'The Grand Heist belongs to the ascendancy Infiltrator, this character is Deadeye',
      );
      // The build is on the older tree 0_5.
      expect(refused(poe2.rowOf('unknown'))).toEqual({
        code: 'unknown-passive',
        message: 'the passive tree 0_5 of this build has no passive 999999',
      });
    },
    ENGINE_MS,
  );

  it(
    'of the own ascendancy takes its choice and a point of the ascendancy',
    ({ poe2 }) => {
      expect(refused(poe2.rowOf('noChoice'))).toEqual({
        code: 'choice-needed',
        message: 'Projectile Proximity Specialisation needs its choice',
        names: ['Far Shot', 'Point Blank'],
      });
      const chosen = measured(poe2.rowOf('choice'));
      expect(heldIn(chosen, 42_416)?.name).toBe('Point Blank');
      const { ascendancyPassives } = chosen.after.facts.identity;
      expect(chosen.notes.path?.pointsSpare).toBe(8 - ascendancyPassives);
    },
    ENGINE_MS,
  );

  it(
    'of two with one name is the one of the id',
    ({ poe2 }) => {
      expect(
        [poe2.rowOf('namesake'), poe2.rowOf('otherNamesake')].map((row) =>
          measured(row).notes.path?.passives.at(-1),
        ),
      ).toEqual([
        { id: 1155, name: 'Devastation' },
        { id: 48_006, name: 'Devastation' },
      ]);
    },
    ENGINE_MS,
  );

  it(
    'that an item grants is measured with its path and marked',
    ({ poe1 }) => {
      expect(measured(poe1.rowOf('grantedNotable')).marks).toEqual(['granted by an item already']);
      const keystone = measured(poe1.rowOf('grantedKeystone'));
      expect(keystone.marks).toEqual(['granted by an item already']);
      expect(keystone.notes.path?.points).toBeGreaterThan(1);
      expect(heldIn(keystone, RESOLUTE_TECHNIQUE)?.name).toBe('Resolute Technique');
      expect(refused(poe1.rowOf('removeGranted')).message).toBe(
        'Resolute Technique is granted by an item, no point is spent on it',
      );
    },
    ENGINE_MS,
  );

  it(
    'of a cluster jewel, and one a jewel reaches with no path',
    ({ poe1 }) => {
      // 65765 and 65767 both lead to it.
      expect(pathOf(poe1.rowOf('cluster'))).toEqual([65_765, 65_766]);
      expect(pathOf(poe1.rowOf('leapt'))).toEqual([49_779]);
      expect(measured(poe1.rowOf('leapt')).notes.assumed).toEqual([
        expect.stringMatching(/^Wand Damage needs no path: .* reaches it$/),
      ]);
    },
    ENGINE_MS,
  );
});

describe('weapon sets', () => {
  it(
    'a passive of set 2 counts there and nowhere else',
    ({ poe2 }) => {
      const told = measured(poe2.rowOf('setTwo'));
      const path = pathOf(poe2.rowOf('setTwo'));
      expect(path.at(-1)).toBe(17_548);
      expect(path.map((id) => heldIn(told, id)?.weaponSet)).toEqual(path.map(() => 2));
      expect(goneOf(told)).toEqual([]);
      expect(refused(poe2.rowOf('ofOtherSet')).message).toBe(
        'Crashing Wave is taken for weapon set 1 already: without `weapon_set` it counts for both',
      );
      expect(refused(poe2.rowOf('socketInSet')).message).toContain(
        'always counts for both weapon sets',
      );
    },
    ENGINE_MS,
  );

  it(
    'a path through the branch of one set makes that branch count for both',
    ({ poe2 }) => {
      const told = measured(poe2.rowOf('throughSet'));
      const branch = [5702, 24_647, 56_045, 61_196];
      const held = told.base.facts.passives.allocated.filter(({ id }) => branch.includes(id));
      expect(held.map(({ weaponSet }) => weaponSet)).toEqual([2, 2, 2, 2]);
      expect(branch.map((id) => heldIn(told, id)?.weaponSet)).toEqual([0, 0, 0, 0]);
      // Without an asked attribute a held passive keeps its own.
      expect(heldIn(told, 61_196)?.name).toBe('Intelligence');
      expect(told.notes.path?.points).toBe(4);
      expect(told.notes.assumed).toContain(
        'counted for one weapon set, counts for both now: Dexterity, Dexterity, Dexterity, Intelligence',
      );
    },
    ENGINE_MS,
  );

  it(
    'PoE1 has none',
    ({ poe1 }) => {
      expect(refused(poe1.rowOf('inSet')).code).toBe('bad-arguments');
    },
    ENGINE_MS,
  );
});

describe('a passive removed', () => {
  it(
    'takes along what hangs on it, each by name',
    ({ poe2, poe1 }) => {
      const corpus = [...poe2.corpus.removals, ...poe1.corpus.removals];
      const rows = [...corpus, poe2.rowOf('removed'), poe1.rowOf('clusterSocket')];
      const named = rows.map((row) => measured(row).notes.removed);

      expect(named).toEqual(rows.map((row) => goneOf(measured(row))));
      expect(measured(poe2.rowOf('removed')).notes.removed).toHaveLength(5);
      expect(measured(poe1.rowOf('clusterSocket')).notes.removed).toHaveLength(5);
      expect(refused(poe2.rowOf('notHeld')).message).toBe('Overzealous is not taken');
    },
    ENGINE_MS,
  );

  it(
    'after it was taken in the same list takes the path behind it too',
    ({ poe1 }) => {
      const told = measured(poe1.rowOf('takenAndGiven'));

      expect(told.notes.removed.map(({ id }) => id)).toEqual([19_144, 28_330, 46_578]);
      expect(outputDifferences(told.base.outputs, told.after.outputs)).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('a mastery and a tattoo', () => {
  it(
    'need a pick that is there, and no effect is taken twice',
    ({ poe1 }) => {
      const { code, names } = refused(poe1.rowOf('noEffect'));
      expect(code).toBe('choice-needed');
      expect(names).toContain('+30 to maximum Life');
      const twice = {
        code: 'does-not-fit',
        message:
          'the effect Minions have 30% increased Area of Effect is taken already, on the passive 34552',
      };
      expect(refused(poe1.rowOf('effectTwice'))).toEqual(twice);
      expect(poe1.effectTwiceWhole).toEqual(twice);
      expect(refused(poe1.rowOf('noTattoo')).names).toContain('Tattoo of the Ngamahu Firewalker');
    },
    ENGINE_MS,
  );
});

describe('the list passives', () => {
  it(
    "holds what PoB's power report holds within 5 points",
    ({ poe2, poe1 }) => {
      expect(poe1.near.map((rows) => rows.length)).toEqual([152, 769]);
      expect(poe2.near.map((rows) => rows.length)).toEqual([334, 23, 206]);
      expect(poe2.tooMany).toEqual({
        ok: true,
        value: {
          refused: {
            code: 'too-many',
            message: 'the list passives holds 1626 rows, more than 1500: narrow it with `within`',
          },
        },
      });
      const all = [...poe1.near, ...poe2.near, poe2.nearInSet].flat();
      expect(all.filter((row) => 'refused' in row)).toEqual([]);
      expect(poe2.nearInSet.length).toBeGreaterThan(0);
    },
    ENGINE_MS,
  );
});

describe('the list anoints', () => {
  it(
    'holds the passives with a recipe, and the row without the worn one',
    ({ poe2, poe1 }) => {
      const worn = (name: string) => ({
        name: 'without the anoint',
        changes: [{ kind: 'anoint', slot: 'Amulet', line: 1, notable: 'none' }],
        marks: [`worn now: ${name}`],
      });
      expect(poe1.anoints.rows).toHaveLength(395 + 1);
      expect(poe1.anoints.rows).toContainEqual(worn('Prodigal Perfection'));
      expect(poe2.anoints.rows).toHaveLength(875 + 1);
      expect(poe2.anoints.rows).toContainEqual(worn('Gem Enthusiast'));
      expect([poe1.anoints.note, poe2.anoints.note]).toEqual([null, null]);
    },
    ENGINE_MS,
  );

  it(
    'of the tree of 1.0 holds the notables with a recipe too',
    ({ poe2 }) => {
      const { rows, note } = poe2.anointsOfNewTree;
      const marks = rows.flatMap((row) => ('marks' in row ? row.marks : []));

      expect(rows).toHaveLength(962 + 1);
      expect(note).toBeNull();
      expect(marks.filter((mark) => mark.startsWith('anoint known in'))).toEqual([]);
      expect(marks).toContain('allocated already');
    },
    ENGINE_MS,
  );
});
