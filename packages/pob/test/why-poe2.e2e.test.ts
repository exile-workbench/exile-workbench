// @layer e2e. S44 AC1, AC6, AC13: every formula of PoE2 against the numbers of a real PoB, on each build of the corpus and on the same builds changed.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { ordinal } from '../src/builds/build-id.ts';
import type { ReadAsk } from '../src/engine/explain-request.ts';
import type { BuildFacts, Change } from '../src/engine/protocol.ts';
import type { End } from '../src/why/formula.ts';
import { poe2Formulas } from '../src/why/poe2/formulas.ts';
import { proofOf, type Proven } from '../src/why/proof.ts';
import { asksForAll, questionFor, withoutFormula, type FormulaTable } from '../src/why/table.ts';
import { sharedEngine, withItem, xmlOf, type Ask } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(90_000);
const withShared = sharedEngine();

const outputsOf = (table: FormulaTable): readonly string[] => [
  ...new Set(table.flatMap(({ outputs }) => outputs)),
];

/** Everything the formulas of `outputs` read, in one request. */
const readOf = (table: FormulaTable, outputs: readonly string[]): ReadAsk =>
  asksForAll(table, outputs);

type State = { readonly xml: string; readonly changes?: readonly Change[] };

const endOf = async (
  ask: Ask,
  { xml, changes = [] }: State,
  outputs?: readonly string[],
): Promise<End & { readonly facts: BuildFacts }> => {
  const table = poe2Formulas();
  const read = readOf(table, outputs ?? outputsOf(table));
  const answer = await ask({ op: 'explain', xml, changes, read });
  if (!answer.ok) {
    throw new Error(`${answer.code}: ${answer.message}`);
  }
  if ('refused' in answer.value) {
    throw new Error(`refused: ${answer.value.refused.message}`);
  }
  return answer.value.after ?? answer.value.base;
};

const provenAt = (end: End, output: string, table = poe2Formulas()): Proven => {
  const question = questionFor(table, { output, end });
  return question === null ? withoutFormula({ output, end }) : proofOf(question);
};

type Held = { readonly rebuilt: readonly string[]; readonly not: readonly string[] };

/** The outputs of the table that PoB holds at this end: the rebuilt ones by name, the others with the words of the proof. */
const heldAt = (end: End): Held => {
  const table = poe2Formulas();
  const all = outputsOf(table)
    .filter((output) => end.outputs.has(output))
    .map((output) => ({ output, proof: provenAt(end, output, table).proof }));
  const rebuilt = all.flatMap(({ output, proof }) => (proof.kind === 'rebuilt' ? [output] : []));
  return {
    rebuilt: rebuilt.toSorted(ordinal),
    not: all.flatMap(({ output, proof }) => {
      switch (proof.kind) {
        case 'rebuilt':
          return [];
        case 'listed':
          return [`${output}: ${proof.why.code}: ${proof.why.text}`];
        case 'nothing':
          return [`${output}: ${proof.why}`];
      }
    }),
  };
};

const OF_THE_SKILL = [
  ...['CritChance', 'PreEffectiveCritChance', 'CritMultiplier', 'Speed', 'GemLevel'],
  ...['AverageDamage', 'CombinedDPS', 'TotalDPS', 'TotalDotDPS'],
] as const;
/** PoB holds these in plain sight for a spell alone: an attack has them in its hand. */
const OF_A_SPELL = [
  ...['PhysicalHitAverage', 'PhysicalCritAverage', 'LightningHitAverage', 'LightningCritAverage'],
  ...['ColdHitAverage', 'ColdCritAverage', 'FireHitAverage', 'FireCritAverage'],
  ...['ChaosHitAverage', 'ChaosCritAverage', 'AverageHit'],
] as const;
const OF_THE_CHARACTER = [
  ...['Life', 'Mana', 'Spirit', 'Str', 'Dex', 'Int'],
  ...['FireResist', 'FireResistTotal', 'ColdResist', 'ColdResistTotal'],
  ...['LightningResist', 'LightningResistTotal', 'ChaosResist', 'ChaosResistTotal'],
  ...['Armour', 'Evasion', 'EnergyShield', 'Ward'],
  ...['MovementSpeedMod', 'EffectiveMovementSpeedMod', 'TotalEHP'],
] as const;

const allOf = (skill: 'spell' | 'attack'): Held => ({
  rebuilt: [
    ...[...OF_THE_CHARACTER, ...OF_THE_SKILL, ...(skill === 'spell' ? OF_A_SPELL : [])],
  ].toSorted(ordinal),
  not: [],
});

describe('every output with a formula', () => {
  it(
    'is rebuilt on every PoE2 build, or is what the table names',
    async () => {
      await withShared('pob2', async (ask) => {
        const flameblast = heldAt(await endOf(ask, { xml: xmlOf('p2-flameblast') }));
        const twoSets = heldAt(await endOf(ask, { xml: xmlOf('p2-made-two-sets') }));
        const stages = heldAt(await endOf(ask, { xml: xmlOf('p2-made-stages') }));

        expect(flameblast).toEqual(allOf('spell'));
        expect(twoSets).toEqual(allOf('attack'));
        expect(stages).toEqual(allOf('attack'));
      });
    },
    ENGINE_MS,
  );

  it(
    'is rebuilt after a change too: another skill, the other weapon set, another stage',
    async () => {
      const other = (group: number, skill: number): readonly Change[] => [
        { kind: 'main-skill', group, skill },
      ];
      const stage = (at: number): readonly Change[] => [
        { kind: 'stage', tree: at, items: at, skills: at, config: at },
      ];
      const stages = xmlOf('p2-made-stages');
      const states: readonly State[] = [
        { xml: xmlOf('p2-made-two-sets'), changes: other(2, 1) },
        { xml: stages, changes: other(1, 2) },
        { xml: stages, changes: stage(1) },
        { xml: stages, changes: stage(3) },
      ];
      await withShared('pob2', async (ask) => {
        const spell = { xml: xmlOf('p2-flameblast'), changes: other(2, 1) };
        const found: Held[] = [];
        for (const state of states) {
          found.push(heldAt(await endOf(ask, state)));
        }

        expect(heldAt(await endOf(ask, spell))).toEqual(allOf('spell'));
        expect(found).toEqual(states.map(() => allOf('attack')));
      });
    },
    ENGINE_MS,
  );
});

type Gem = { readonly name: string; readonly id: string; readonly skill?: string };

/** The build with its gem `from` made another one of PoB's data. */
const withGem = (xml: string, from: string, { name, id, skill = id }: Gem): string =>
  xml.replace(new RegExp(String.raw`<Gem [^>]*nameSpec="${from}"[^>]*>`), (tag) =>
    tag
      .replace(/gemId="[^"]*"/, `gemId="Metadata/Items/Gems/SkillGem${id}"`)
      .replace(/skillId="[^"]*"/, `skillId="${skill}Player"`)
      .replace(/variantId="[^"]*"/, `variantId="${id}"`)
      .replace(/nameSpec="[^"]*"/, `nameSpec="${name}"`),
  );

const mace = (fire: string, speed: string): string => `Rarity: RARE
Corpus Mace
Smithing Hammer
Quality: 20
Implicits: 0
120% increased Physical Damage
Adds ${fire} Fire Damage
${speed}% increased Attack Speed
+1% to Critical Hit Chance`;
const CROSSBOW = `Rarity: RARE
Corpus Crossbow
Makeshift Crossbow
Quality: 20
Implicits: 0
100% increased Physical Damage
20% increased Attack Speed`;
const SHIELD = `Rarity: RARE
Corpus Shield
Splintered Tower Shield
Implicits: 0
100% increased Armour`;

const GRANTS_MIRAGES = `Rarity: RARE
Corpus Gloves
Cultist Gauntlets
Implicits: 0
Grants Skill: Level 20 Dancing Mirages`;

const armed = (gem: Gem, weapon: string, other: string): State => {
  const held = withItem(xmlOf('p2-made-two-sets'), { slot: 'Weapon 1', text: weapon });
  return {
    xml: withGem(withItem(held, { slot: 'Weapon 2', text: other }), 'Lightning Arrow', gem),
  };
};
const cast = (gem: Gem): State => ({ xml: withGem(xmlOf('p2-flameblast'), 'Flameblast', gem) });

describe('a formula for a case no build of the corpus has', () => {
  it(
    "rebuilds PoB's numbers of two weapons, a crossbow and a shield",
    async () => {
      const states: readonly State[] = [
        armed(
          { name: 'Boneshatter', id: 'Boneshatter' },
          mace('5 to 20', '5'),
          mace('9 to 50', '15'),
        ),
        armed(
          {
            name: 'High Velocity Rounds',
            id: 'HighVelocityRounds',
            skill: 'HighVelocityRoundsAmmo',
          },
          CROSSBOW,
          'Rarity: NORMAL\nBroadhead Quiver',
        ),
        armed({ name: 'Shield Wall', id: 'ShieldWall' }, mace('5 to 20', '5'), SHIELD),
        armed({ name: 'Shield Charge', id: 'ShieldCharge' }, mace('5 to 20', '5'), SHIELD),
      ];
      await withShared('pob2', async (ask) => {
        const found: (readonly [string | undefined, Held])[] = [];
        for (const state of states) {
          const end = await endOf(ask, state);
          found.push([end.facts.mainSkill?.name, heldAt(end)]);
        }

        expect(found).toEqual(
          ['Boneshatter', 'High Velocity Rounds', 'Shield Wall', 'Shield Charge'].map((name) => [
            name,
            allOf('attack'),
          ]),
        );
      });
    },
    ENGINE_MS,
  );

  it(
    'rebuilds them of a totem, a set cast time, no cast time and a hit that only makes ailments',
    async () => {
      const states: readonly State[] = [
        cast({ name: 'Dark Effigy', id: 'DarkEffigy' }),
        // Since 3d1307f50 no gem but an item gives it: the group it makes is the last one.
        {
          xml: xmlOf('p2-made-two-sets'),
          changes: [
            { kind: 'item', slot: 'Gloves', text: GRANTS_MIRAGES, carry: [] },
            { kind: 'main-skill', group: 9, skill: 1 },
          ],
        },
        cast({ name: 'Flame Wall', id: 'FlameWall' }),
        { xml: xmlOf('p2-flameblast'), changes: [{ kind: 'main-skill', group: 3, skill: 1 }] },
      ];
      await withShared('pob2', async (ask) => {
        const skills: (string | undefined)[] = [];
        const left: string[] = [];
        for (const state of states) {
          const end = await endOf(ask, state);
          skills.push(end.facts.mainSkill?.name);
          // A skill that does not hit makes no damage: PoB holds a 0, and a 0 of nothing has no formula.
          left.push(
            ...heldAt(end).not.filter((said) => end.outputs.get(said.split(':')[0] ?? '') !== 0),
          );
        }

        expect(skills).toEqual([
          'Dark Effigy',
          'Dancing Mirages',
          'Flame Wall',
          'Virtuous Barrier',
        ]);
        expect(left).toEqual([]);
      });
    },
    ENGINE_MS,
  );

  it(
    'rebuilds them with a chance that is lucky, a ward and one thing turned into another',
    async () => {
      const typed = [
        'Your Critical Hit Chance is Lucky',
        'Converts all Evasion Rating to Armour',
        '20% of Maximum Life Converted to Energy Shield',
        '+200 to maximum Runic Ward',
        '30% of Physical Damage converted to Fire Damage',
        'Gain 20% of Damage as extra Cold Damage',
      ].join('\n');
      const xml = xmlOf('p2-made-two-sets').replace(
        '<ConfigSet id="1">',
        (tag) => `${tag}<Input name="customMods" string="${typed}"/>`,
      );
      await withShared('pob2', async (ask) => {
        const end = await endOf(ask, { xml });

        // PoB read the lines: without them there is evasion, and nothing of the others.
        expect(end.outputs.get('Evasion')).toBe(0);
        expect(end.outputs.get('Armour')).toBeGreaterThan(0);
        expect(end.outputs.get('EnergyShield')).toBeGreaterThan(0);
        expect(end.outputs.get('Ward')).toBe(200);
        expect(heldAt(end)).toEqual(allOf('attack'));
      });
    },
    ENGINE_MS,
  );
});

describe('a fixed or capped number', () => {
  it(
    'names the passive that fixes life and the sum above the cold cap',
    async () => {
      await withShared('pob2', async (ask) => {
        const end = await endOf(ask, { xml: xmlOf('p2-flameblast') }, ['Life', 'ColdResist']);
        const life = provenAt(end, 'Life');
        const by = life.settled?.kind === 'fixed' ? life.settled.by : '';

        expect(life.settled).toMatchObject({ kind: 'fixed', value: 1 });
        expect(end.read.groups.find(({ id }) => id === by)).toMatchObject({
          failed: null,
          lines: [{ source: { kind: 'passive', name: 'Chaos Inoculation' } }],
        });
        expect(provenAt(end, 'ColdResist').settled).toEqual({
          ...{ kind: 'cap', before: 101, cap: 75, above: 26 },
        });
      });
    },
    ENGINE_MS,
  );
});

describe('an output with no formula', () => {
  it(
    "is listed with PoB's text and never with a part",
    async () => {
      const output = 'LifeRegenRecovery';
      await withShared('pob2', async (ask) => {
        const end = await endOf(ask, { xml: xmlOf('p2-flameblast') }, [output]);

        // No question, so nothing can be asked for the part of a source.
        expect(questionFor(poe2Formulas(), { output, end })).toBeNull();
        expect(withoutFormula({ output, end })).toEqual({
          proof: {
            kind: 'listed',
            why: { code: 'no-formula', text: 'there is no formula for LifeRegenRecovery here' },
            made: null,
          },
          ...{ settled: null, steps: [] },
          groups: [
            { id: 'LifeRegenRecovery 2 BASE', kind: 'flat', label: 'Sources', total: 0 },
            {
              ...{ id: 'LifeRegenRecovery 3 INC', kind: 'increased', total: 35 },
              label: 'Increased Life Recovery',
            },
          ],
          pobText: ['Life Regeneration:', '0.0 (base)', '= 0.0 per second'],
        });
      });
    },
    ENGINE_MS,
  );
});
