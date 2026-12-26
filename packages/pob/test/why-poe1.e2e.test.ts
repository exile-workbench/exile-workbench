// @layer e2e. S44 AC2, AC12, AC26, AC30: every formula of PoE1 against the numbers of a real PoB, on each build of the corpus, on its changed states and with typed modifiers.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { corpusBuilds } from '../../../tools/pob-corpus/src/builds.ts';
import { damageRows } from '../src/answers/damage.ts';
import type { ReadAsk } from '../src/engine/explain-request.ts';
import type { BuildFacts, Change } from '../src/engine/protocol.ts';
import type { FoundSource } from '../src/why/explanation.ts';
import type { End } from '../src/why/formula.ts';
import { poe1Formulas } from '../src/why/poe1/formulas.ts';
import { proofOf } from '../src/why/proof.ts';
import type { Proven } from '../src/why/proof.ts';
import { sourcesOf } from '../src/why/sources.ts';
import { asksFor, questionFor, withoutFormula } from '../src/why/table.ts';
import { changesOf, expectedOutputs, sharedEngine, xmlOf } from './corpus.testkit.ts';
import type { Ask } from './corpus.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';
import { loaded, wear } from './rank.testkit.ts';
import { whyOf } from './why.testkit.ts';

const ENGINE_MS = loadScaledMs(120_000);
const withShared = sharedEngine();
const { withPob } = sharedPobs();

/** Modifiers typed into the config, for the parts of a formula no build of the corpus has a line for. `after` = a case of the corpus made first. */
const TYPED = [
  {
    ...{ build: 'p1-vortex', after: null, name: 'pools that become others' },
    text: [
      ...['+100 to Ward', '50% increased Ward', '30% more maximum Mana'],
      '10% of Maximum Life Converted to Energy Shield',
      'Gain 10% of Maximum Mana as Extra Maximum Energy Shield',
      'Movement Speed cannot be modified to below Base Value',
      '300% reduced Movement Speed',
    ],
  },
  {
    ...{ build: 'p1-vortex', after: null, name: 'a chain of conversions' },
    text: [
      ...['Adds 100 to 200 Physical Damage to Spells', 'Adds 10 to 100 Lightning Damage to Spells'],
      ...['40% more Maximum Lightning Damage', '30% of Fire Damage Converted to Chaos Damage'],
      'Gain 20% of Physical Damage as Extra Lightning Damage',
      '40% of Physical Damage Converted to Cold Damage',
      '50% of Cold Damage Converted to Fire Damage',
      'Gain 10% of Cold Damage as Extra Chaos Damage',
    ],
  },
  {
    ...{ build: 'p1-perforate', after: null, name: 'armour that is ignored' },
    text: [
      'Overwhelm 20% Physical Damage Reduction',
      '50% of Physical Damage Converted to Cold Damage',
      'Hits have 30% chance to ignore Enemy Physical Damage Reduction',
    ],
  },
  {
    ...{ build: 'p1-toxic-rain', after: null, name: 'evasion as armour and lucky critical hits' },
    text: ['Iron Reflexes', 'Your Critical Strike Chance is Lucky'],
  },
  {
    ...{ build: 'p1-dual-savior', after: 'main skill Double Strike' },
    name: 'an element on both weapons',
    text: ['Adds 10 to 100 Cold Damage to Attacks', 'Your Critical Strike Chance is Lucky'],
  },
] as const;

type State = {
  readonly name: string;
  readonly build: string;
  /** The case of the corpus, null = the build itself or typed modifiers. */
  readonly corpusCase: string | null;
  readonly facts: BuildFacts;
  readonly end: End;
};

/** Built once: it holds every case of PoB's code for both actors. */
const TABLE = poe1Formulas();
const OUTPUTS: readonly string[] = [...new Set(TABLE.flatMap(({ outputs }) => outputs))] as const;

const byId = <Asked extends { readonly id: string }>(asks: readonly Asked[]): readonly Asked[] => [
  ...new Map(asks.map((each) => [each.id, each])).values(),
];

/** Everything the table reads, in one request. */
const readAll = (): ReadAsk => {
  const asks = OUTPUTS.map((output) => asksFor(TABLE, output));
  return {
    groups: byId(asks.flatMap(({ groups }) => groups)),
    values: byId(asks.flatMap(({ values }) => values)),
    breakdowns: [...new Set(asks.flatMap(({ breakdowns }) => breakdowns))],
  };
};

const stateOf = async (
  ask: Ask,
  {
    changes,
    ...named
  }: Pick<State, 'name' | 'build' | 'corpusCase'> & {
    readonly changes: readonly Change[];
  },
  read: ReadAsk,
): Promise<State> => {
  const answer = await ask({ op: 'explain', xml: xmlOf(named.build), changes, read });
  if (!answer.ok) {
    throw new Error(`${answer.code}: ${answer.message}`);
  }
  if ('refused' in answer.value) {
    throw new Error(`refused: ${answer.value.refused.message}`);
  }
  const end = answer.value.after ?? answer.value.base;
  return { ...named, facts: end.facts, end };
};

/** Each build, each of its corpus cases the engine can make, and the typed modifiers. */
const statesOf = async (ask: Ask): Promise<readonly State[]> => {
  const read = readAll();
  const states: State[] = [];
  const builds = corpusBuilds().filter((each) => each.vendor === 'pob1');
  for (const { id: build, cases } of builds.filter((each) => each.whatIfOf === undefined)) {
    const plain = { name: build, build, corpusCase: null, changes: [] } as const;
    const whole = await stateOf(ask, plain, read);
    states.push(whole);
    const changed = [
      ...cases.map((wanted) => ({
        ...{ name: `${build}, ${wanted.id}`, corpusCase: wanted.id },
        changes: changesOf(wanted, whole.facts),
      })),
      ...TYPED.filter((each) => each.build === build).map(({ name, text, after }) => ({
        ...{ name: `${build}, ${name}`, corpusCase: null },
        changes: [
          ...cases
            .filter(({ id }) => id === after)
            .flatMap((wanted) => changesOf(wanted, whole.facts)),
          {
            ...({ kind: 'custom-mods', act: 'set', title: 'typed', on: 'on' } as const),
            text: text.join('\n'),
          },
        ],
      })),
    ];
    for (const each of changed.filter(({ changes }) => changes.length > 0)) {
      states.push(await stateOf(ask, { build, ...each }, read));
    }
  }
  return states;
};

/** All states, read once on one engine before the first test. */
const readStates = (): (() => readonly State[]) => {
  let states: readonly State[] = [];
  beforeAll(async () => {
    states = await withShared('pob1', statesOf);
  }, ENGINE_MS);
  return () => states;
};
const allStates = readStates();

const provenAt = (end: End, output: string): Proven => {
  const question = questionFor(TABLE, { output, end });
  return question === null ? withoutFormula({ output, end }) : proofOf(question);
};

const toldOf = ({ proof }: Proven): string => {
  switch (proof.kind) {
    case 'rebuilt':
      return 'rebuilt';
    case 'listed':
      return `${proof.why.code}: ${proof.why.text}`;
    case 'nothing':
      return proof.why;
  }
};

const named = (name: string): State => {
  const state = allStates().find((each) => each.name === name);
  if (state === undefined) {
    throw new Error(`no state ${name}`);
  }
  return state;
};

/** The numbers that are not rebuilt, by the state and the output, with the reason. */
const NOT_REBUILT: readonly string[] = [] as const;

/** Rebuilt, and 0 in every state: their lines have never been held against a number. */
const ALWAYS_0: readonly string[] = [
  ...['Minion.Mana', 'Minion.Ward', 'Minion.PhysicalHitAverage', 'Minion.PhysicalCritAverage'],
  ...['Minion.LightningHitAverage', 'Minion.LightningCritAverage'],
  ...['Minion.FireHitAverage', 'Minion.FireCritAverage'],
  ...['Minion.ChaosHitAverage', 'Minion.ChaosCritAverage', 'Minion.TotalDotDPS'],
] as const;

describe('every output with a formula', () => {
  it('is rebuilt on every PoE1 build, or is what the table names', { timeout: ENGINE_MS }, () => {
    const told = allStates().flatMap(({ name, end }) =>
      OUTPUTS.filter((output) => end.outputs.has(output)).map((output) => {
        const told = toldOf(provenAt(end, output));
        return { output, name, value: end.outputs.get(output), told };
      }),
    );
    const rebuilt = told.filter((each) => each.told === 'rebuilt');
    const proven = new Set(rebuilt.filter(({ value }) => value !== 0).map(({ output }) => output));

    expect(allStates()).toHaveLength(30);
    expect(
      told
        .filter((each) => each.told !== 'rebuilt')
        .map((each) => `${each.name}, ${each.output}: ${each.told}`),
    ).toEqual(NOT_REBUILT);
    expect(OUTPUTS.filter((output) => !proven.has(output))).toEqual(ALWAYS_0);
  });
});

describe('the word damage', () => {
  it.each([
    ['p1-vortex', null, 'CombinedDPS'],
    ['p1-perforate', null, 'CombinedDPS'],
    ['p1-spectre', 'main skill Raise Spectre', 'Minion.CombinedDPS'],
  ] as const)(
    'is the number stats prints first, for a minion skill too: %s, %s',
    (build, corpusCase, output) => {
      const { end, facts } = named(corpusCase === null ? build : `${build}, ${corpusCase}`);
      const [first] = damageRows(end.outputs, facts);
      const { proof, steps } = provenAt(end, first?.name ?? '');

      expect(first?.name).toBe(output);
      expect(proof.kind).toBe('rebuilt');
      const wanted = expectedOutputs(build, corpusCase ?? undefined).get(output);
      expect(steps[0]?.value).toBeCloseTo(Number(wanted), 2);
      expect(Number(wanted)).toBeGreaterThan(0);
    },
  );
});

/** What feeds the level of the main skill behind its damage. */
const levelSources = ({ end, facts }: State): readonly FoundSource[] => {
  const feeding = questionFor(TABLE, { output: 'CombinedDPS', end })?.formula.feeds ?? [];
  return sourcesOf(end.read, { facts, options: [], feeding })
    .map(({ source }) => source)
    .filter(({ feeds }) => feeds.some(({ output }) => output === 'GemLevel'));
};
const levelsFrom = ({ feeds }: Pick<FoundSource, 'feeds'>): number =>
  feeds.find(({ output }) => output === 'GemLevel')?.amount ?? 0;

describe('the level of the main skill', () => {
  it(
    'is what its sources feed together, in every state that has one',
    { timeout: ENGINE_MS },
    () => {
      const levels = allStates()
        .filter(({ end }) => end.outputs.has('GemLevel'))
        .map((state) => ({
          name: state.name,
          fed: levelSources(state).reduce((sum, source) => sum + levelsFrom(source), 0),
          level: state.end.outputs.get('GemLevel'),
        }));

      expect(levels.filter(({ fed, level }) => fed !== level)).toEqual([]);
      expect(levels.length).toBeGreaterThan(20);
    },
  );

  // A thing with two lines of one size has none it can be told by: the wand of p1-summoner-import.
  it.each([
    [
      'p1-vortex',
      [
        'gem Vortex: 21',
        'item Loath Sanctuary, Vaal Spirit Shield: 1, +1 to Level of all Cold Spell Skill Gems',
        'item Maelstrom Cry, Imbued Wand: 1, +1 to Level of all Cold Spell Skill Gems',
      ],
    ],
    ['p1-ci-winter-orb', ['gem Winter Orb: 20']],
    [
      'p1-toxic-rain',
      [
        'gem Awakened Void Manipulation: 1',
        'gem Empower: 4',
        'gem Toxic Rain: 21',
        'item New Item, Thicket Bow: 3, +2 to Level of Socketed Bow Gems, +1 to Level of Socketed Gems',
      ],
    ],
    [
      'p1-summoner-import',
      [
        'gem Raise Spectre: 21',
        'item Dusk Clasp, Carrion Queen Talisman: 1, +1 to Level of all Skill Gems',
        'item Entropy Song, Convoking Wand: 2',
        'item Tempest Sole, Leviathan Greaves: 1, +1 to Level of all Raise Spectre Gems',
        "item The Dark Monarch, Lich's Circlet: 1, +1 to Level of all Minion Skill Gems",
      ],
    ],
  ])('is fed by things with a name and their lines: %s', (name, things) => {
    const told = levelSources(named(name)).map((source) => {
      const lines = source.lines
        .filter(({ modifier }) => /^Gem.*Level$/u.test(modifier))
        .flatMap(({ text }) => (text === null ? [] : [text]));
      return [`${source.kind} ${source.name}: ${String(levelsFrom(source))}`, ...lines].join(', ');
    });

    expect(new Set(told)).toEqual(new Set(things));
  });

  it(
    'is fed by an amulet that has no part, and the amulet is taken off and measured',
    async () => {
      await withPob(async (pob) => {
        const worn = await pob.made('change', {
          build_id: await loaded(pob, 'p1-ci-winter-orb'),
          changes: [
            wear(
              'Amulet',
              'Rarity: RARE\nHoarfrost\nCoral Amulet\n--------\n+2 to Level of all Cold Skill Gems',
            ),
          ],
        });

        const { data } = await whyOf(pob, {
          ...{ build_id: worn, output: 'damage', measure_top: 2, wait_s: 50 },
        });

        const amulet = data.sources.find(({ where }) => where === 'Amulet');
        expect(amulet?.feeds).toEqual([{ output: 'GemLevel', amount: 2 }]);
        expect(amulet?.part).toBeNull();
        const worth = data.worth.find(({ source }) => source === amulet?.name);
        expect(worth?.row.status).toBe('measured');
        expect(Number(worth?.row.columns[0]?.relative)).toBeLessThan(0);
      });
    },
    ENGINE_MS,
  );
});

describe('what the enemy lets through', () => {
  const through = (state: State, output: string): readonly string[] =>
    provenAt(state.end, output).steps.flatMap(({ terms }) =>
      terms
        .filter(({ from }) => from === 'divided')
        .map(({ label, value }) => `${label}: ${Number(value).toFixed(3)}`),
    );

  // The three figures PoB prints of them, as the spec recorded them.
  it.each([
    ['p1-vortex', 'ColdHitAverage', 'cold damage the enemy lets through: 1.551'],
    ['p1-cospri-coc', 'ColdHitAverage', 'cold damage the enemy lets through: 1.800'],
  ] as const)("is the quotient that PoB's own text shows: %s, %s", (name, output, figure) => {
    const { proof } = provenAt(named(name).end, output);

    expect(through(named(name), output)).toEqual([figure]);
    expect(proof).toMatchObject({ kind: 'rebuilt' });
    expect(proof.kind === 'rebuilt' && proof.takenAsIs).toContain(figure.split(':')[0]);
  });

  it("falls to listed when PoB's text shows another figure", () => {
    const { end } = named('p1-vortex');
    const breakdowns = end.read.breakdowns.map((each) => ({
      ...each,
      text: each.text.map((line) => line.replace('x 1.551 (effective', 'x 1.552 (effective')),
    }));

    expect(
      toldOf(provenAt({ ...end, read: { ...end.read, breakdowns } }, 'ColdHitAverage')),
    ).toMatch(/^does-not-add-up: .* text shows 1\.552$/u);
  });
});
