// @layer e2e. S43 R12, R37, AC70: the kinds `weapon-sets`, `skill-choices`, `skill-group` and `custom-mods` on a real PoB. The kind `tree` has compare-tree.e2e.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Change, MainSkill, Measured } from '../src/engine/protocol.ts';
import {
  measuredOf,
  outputDifferences,
  sharedEngine,
  withEngine,
  xmlOf,
  type Ask,
  type Vendor,
} from './corpus.testkit.ts';
import { refusalOf, toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const onEngine = sharedEngine();

type Case = {
  readonly name: string;
  readonly changes: readonly Change[];
  /** What the main skill reads after it, or what else the change is seen by. */
  readonly main?: Partial<MainSkill>;
};

type GroupChange = Extract<Change, { readonly kind: 'skill-group' }>;
const GEM = 'Metadata/Items/Gems/SkillGem';
const gem = (id: string) => ({ gem: `${GEM}${id}`, level: 10, quality: 0, on: 'on' }) as const;
const groupOf = (...ids: readonly string[]): GroupChange => ({
  kind: 'skill-group',
  gems: ids.map(gem),
});
type Choices = Omit<Extract<Change, { readonly kind: 'skill-choices' }>, 'kind'>;
const choose = (choices: Choices): Change => ({ kind: 'skill-choices', ...choices });
const LIFE = '10% increased maximum Life';
const QUOTED = `${LIFE}\n  +50 to maximum Mana  \n\nsay "x" to <y> & 'z'`;
// PoB keeps no space at either end of a text it loads.
const ROOMY = `  ${QUOTED}\n `;
const block = (title: string, text: string, on: 'on' | 'off' = 'on'): Change => ({
  ...{ kind: 'custom-mods', act: 'set', title, text, on },
});

/** A new group of this skill as the main one, with a choice in it. */
const mainGroup = (group: number, id: string, choices: Partial<Choices>): readonly Change[] => [
  groupOf(id),
  { kind: 'main-skill', group, skill: 1 },
  choose({ group, skill: 1, ...choices }),
];

const BUILDS = { pob1: 'p1-cospri-coc', pob2: 'p2-made-two-sets' } as const;

const CASES: Readonly<Record<Vendor, readonly Case[]>> = {
  pob1: [
    {
      name: 'a part with stages',
      changes: mainGroup(10, 'BladeFlurry', { part: 'channel & release', stages: 3 }),
      main: { name: 'Blade Flurry', part: 'Channel & Release', stages: 3 },
    },
    {
      name: 'a minion',
      changes: mainGroup(10, 'SummonSkeletons', { minion: 'Summoned Skeleton Caster' }),
      main: { name: 'Summon Skeletons', minion: 'Summoned Skeleton Caster' },
    },
    {
      name: 'the aura of a Vaal gem',
      changes: [choose({ group: 7, skill: 3, secondEffect: 'off' })],
    },
    { name: 'a group that is off', changes: [choose({ group: 1, skill: 1, on: 'off' })] },
    { name: 'a new group', changes: [groupOf('Determination')] },
    { name: 'custom modifiers', changes: [block('a "b" & <c>', ROOMY)] },
  ],
  pob2: [
    { name: 'a weapon set', changes: [{ kind: 'weapon-sets', group: 3, sets: [2] }] },
    {
      name: 'a part',
      changes: [choose({ group: 1, skill: 1, part: 'Beam' })],
      main: { name: 'Lightning Arrow', part: 'Beam' },
    },
    {
      name: 'stages',
      changes: mainGroup(9, 'Flameblast', { stages: 2 }),
      main: { name: 'Flameblast', stages: 2 },
    },
    {
      name: 'a gem that is off',
      changes: [
        choose({ group: 1, skill: 1, gem: { place: 2, gem: `${GEM}RageSupport`, on: 'off' } }),
      ],
    },
    {
      name: 'a new group in one weapon set',
      changes: [
        {
          ...groupOf('Fireball'),
          ...{ kind: 'skill-group', gems: [gem('Fireball')], weaponSets: [1] },
        },
      ],
    },
    { name: 'custom modifiers', changes: [block('a "b" & <c>', ROOMY)] },
  ],
} as const;

/** What a build reads as, without the passives asked for: they are of the text, not of PoB. */
const readOf = ({ facts }: Measured) => ({
  ...{ skillGroups: facts.skillGroups, mainSkill: facts.mainSkill, config: facts.config },
});

const withBuild = async <T>(
  vendor: Vendor,
  work: (ask: Ask, xml: string) => Promise<T>,
): Promise<T> => await onEngine(vendor, async (ask) => work(ask, xmlOf(BUILDS[vendor])));

describe('a kind of S43', () => {
  it.each(['pob1', 'pob2'] as const)(
    'reads the same from its saved text in a fresh engine, in both games: %s',
    async (vendor) => {
      const made = await withBuild(vendor, async (ask, xml) => {
        const list = [];
        for (const { name, changes, main } of CASES[vendor]) {
          const { base, after } = toldOf(await ask({ op: 'try', xml, changes }));
          const stored = measuredOf(await ask({ op: 'measure', xml, changes }));
          list.push({ name, main, base, after, stored });
        }
        return list;
      });

      await withEngine(vendor, async (ask) => {
        for (const { name, main, base, after, stored } of made) {
          const again = measuredOf(await ask({ op: 'measure', xml: stored.xml, changes: [] }));
          expect(outputDifferences(after.outputs, again.outputs), name).toEqual([]);
          expect(readOf(again), name).toEqual(readOf(stored));
          expect(readOf(stored), name).not.toEqual(readOf({ ...stored, facts: base.facts }));
          expect(again.facts.mainSkill, name).toMatchObject(main ?? {});
        }
      });
    },
    3 * ENGINE_MS,
  );
});

describe('custom modifiers', () => {
  it(
    'name the lines PoB does not read, and a block that is off, empty or taken away gives nothing',
    async () => {
      await withBuild('pob2', async (ask, xml) => {
        const tried = async (...changes: readonly Change[]) => {
          const { base, after, notes } = toldOf(await ask({ op: 'try', xml, changes }));
          const { customMods } = after.facts.config;
          return {
            moved: outputDifferences(base.outputs, after.outputs).length,
            notes,
            customMods,
          };
        };

        const read = await tried(block('mine', ROOMY));
        expect(read.moved).toBeGreaterThan(0);
        expect(read.notes.notRead).toEqual([{ of: 'mine', line: `say "x" to <y> & 'z'` }]);
        expect(read.customMods).toEqual([{ title: 'mine', enabled: true, text: QUOTED }]);

        const gone: readonly Change[] = [
          block('mine', LIFE),
          { kind: 'custom-mods', act: 'remove', title: 'mine' },
        ];
        expect(await tried(block('mine', LIFE, 'off'))).toMatchObject({ moved: 0 });
        expect(await tried(block('mine', ''))).toMatchObject({ moved: 0, customMods: [] });
        expect(await tried(...gone)).toMatchObject({ moved: 0, customMods: [] });
      });
    },
    ENGINE_MS,
  );
});

describe('a new skill group', () => {
  it(
    'says that no item holds it, and how many gems no item can link',
    async () => {
      await withBuild('pob1', async (ask, xml) => {
        const assumed = async (...ids: readonly string[]) =>
          toldOf(await ask({ op: 'try', xml, changes: [groupOf(...ids)] })).notes.assumed;

        const held = 'no item holds the new skill group: Path of Building counts all its gems';
        expect(await assumed('Determination')).toEqual([held]);
        expect(
          await assumed(
            'Determination',
            'Grace',
            'Haste',
            'Discipline',
            'Clarity',
            'Wrath',
            'Anger',
          ),
        ).toEqual([`${held}, and no item links 7`]);
      });
    },
    ENGINE_MS,
  );
});

// Last: an engine that refused is not lent again.
type Refused = { readonly change: Change; readonly code: string; readonly message: RegExp };

const refuses = async (vendor: Vendor, list: readonly Refused[]): Promise<void> =>
  withBuild(vendor, async (ask, xml) => {
    for (const { change, code, message } of list) {
      const refused = refusalOf(await ask({ op: 'try', xml, changes: [change] }));
      expect(refused.code, refused.message).toBe(code);
      expect(refused.message).toMatch(message);
    }
  });

describe('a change PoB cannot make', () => {
  it(
    'is refused in PoE1 when it names a weapon set',
    async () => {
      const message = /gives no skill a weapon set/u;
      const gems = [gem('Determination')];
      await refuses('pob1', [
        { change: { kind: 'weapon-sets', group: 1, sets: [1] }, code: 'does-not-fit', message },
        { change: { kind: 'skill-group', gems, weaponSets: [1] }, code: 'does-not-fit', message },
      ]);
    },
    ENGINE_MS,
  );

  it(
    'is refused with its reason in PoE2: choices a skill has not, a granted gem, a set it cannot run in',
    async () => {
      const at = { group: 1, skill: 1 } as const;
      const granted = { place: 1, gem: `${GEM}MirageDeadeye`, on: 'off' } as const;
      await refuses('pob2', [
        { change: choose({ ...at, part: 'zz' }), code: 'bad-arguments', message: /no choice zz/u },
        { change: choose({ ...at, stages: 3 }), code: 'does-not-fit', message: /no stages/u },
        { change: choose({ ...at, minion: 'zz' }), code: 'does-not-fit', message: /no minion/u },
        {
          change: choose({ ...at, secondEffect: 'off' }),
          ...{ code: 'does-not-fit', message: /no second effect/u },
        },
        {
          change: choose({ group: 4, skill: 1, gem: granted }),
          ...{ code: 'not-applied', message: /did not switch Mirage Deadeye/u },
        },
        {
          change: { kind: 'weapon-sets', group: 2, sets: [1] },
          ...{ code: 'not-applied', message: /Whirling Slash off the weapon set 1/u },
        },
        {
          change: { kind: 'weapon-sets', group: 1, sets: [2] },
          ...{ code: 'not-applied', message: /Lightning Arrow off the weapon set 2/u },
        },
        {
          // A mace skill beside a bow and a spear: PoB counts it in both sets, as if it ran there.
          change: { ...groupOf('Boneshatter'), weaponSets: [1] },
          ...{ code: 'does-not-fit', message: /Boneshatter can run in no weapon set/u },
        },
        {
          change: { kind: 'custom-mods', act: 'remove', title: 'zz' },
          ...{ code: 'unknown-option', message: /no block of custom modifiers/u },
        },
      ]);
    },
    ENGINE_MS,
  );
});
