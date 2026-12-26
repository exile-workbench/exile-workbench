// @layer e2e. S41 R1a, AC64: an engine that puts a loaded build back answers as one that loads it anew each time. Real engines
// both: a kept answer could stand for what an earlier request left behind.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Change, EngineAnswer } from '../src/engine/protocol.ts';
import { sharedEngine, xmlOf, type Vendor } from './corpus.testkit.ts';
import { loadAnew, ofRequest, differenceAt } from './recorded.testkit.ts';
import { brokenKinds } from './try.testkit.ts';

const onReal = sharedEngine('real');
const ORDER_MS = loadScaledMs(120_000);
const COUNT = join(import.meta.dirname, 'count-builds.lua');

/** One request on a corpus build, by what it does to the next one. */
type Step = {
  readonly name: string;
  readonly build: string;
  readonly ask: Readonly<Record<string, unknown>>;
};

const GEM = 'Metadata/Items/Gems/SkillGem';
const RING = 'Rarity: RARE\nCorpus Loop\nIron Ring\nImplicits: 0\n+60 to maximum Life';
const ring = {
  ...{ kind: 'item', slot: 'Ring 1', text: RING, carry: [] },
} as const satisfies Change;
const empty = (slot: string): Change => ({ kind: 'empty', slot });
const boss = (value: string): Change => ({ kind: 'config', option: 'enemyIsBoss', value });
const block = (act: 'set' | 'remove'): Change =>
  act === 'set'
    ? { kind: 'custom-mods', act, title: 'mine', text: '10% increased maximum Life', on: 'on' }
    : { kind: 'custom-mods', act, title: 'mine' };
/** Off and on again: the notes tell every line of the gem, and would again for the next change of its group if they stayed. */
const offAndOn = (group: number, place: number, id: string): readonly Change[] => {
  const which = { place, gem: `${GEM}${id}` };
  return [
    { kind: 'skill-choices', group, skill: 1, gem: { ...which, on: 'off' } },
    { kind: 'gem', act: 'set', group, ...which, level: 3, quality: 5, on: 'on' },
  ];
};
const newGroup = (id: string): Change => ({
  kind: 'skill-group',
  gems: [{ gem: `${GEM}${id}`, level: 10, quality: 0, on: 'on' }],
});
const READ = {
  groups: [
    ...[{ id: 'life', store: 'character', under: { set: 'none' }, type: 'BASE', names: ['Life'] }],
    // Neither build has a minion: this group fails, and the engine stays sound.
    ...[{ id: 'none', store: 'minion', under: { set: 'none' }, type: 'INC', names: ['Damage'] }],
  ],
  values: [],
  breakdowns: ['Life', 'FireResist', 'CritChance'],
} as const;

const steps = (build: string) => {
  const step = (name: string, ask: Step['ask']): Step => ({ name, build, ask });
  return {
    step,
    tried: (name: string, ...changes: readonly Change[]): Step =>
      step(name, { op: 'try', changes }),
    /** What a next request could still see is looked for with another change, not with the same one. */
    after: (what: string, ...changes: readonly Change[]): Step =>
      step(`a ring, after ${what}`, { op: 'try', changes: [ring, ...changes] }),
  };
};

/** On both games: an item, the config, a change that is refused with another one made, each kind of request, an error of our own. */
const common = (build: string): readonly Step[] => {
  const { step, tried, after } = steps(build);
  return [
    step('the build as it is', { op: 'measure', changes: [] }),
    tried('nothing changed'),
    tried('a ring', ring),
    tried('another boss', boss('Uber')),
    step('no boss, saved', { op: 'measure', changes: [boss('None')] }),
    after('the boss'),
    tried('a refused change behind one that was made', boss('Uber'), empty('Nope')),
    after('the refused one'),
    tried('a block of modifiers', block('set')),
    tried('the block made and gone', block('set'), block('remove')),
    step('an explanation', { op: 'explain', changes: [boss('Uber')], read: READ }),
    step('an item text as PoB reads it', {
      ...{ op: 'read-listing', slot: 'Ring 1', from: { text: RING } },
    }),
    step('the passives near the tree', {
      op: 'list',
      ask: { list: 'passives', within: 3, types: 'notables and keystones', weaponSet: 0 },
    }),
    step('what a line is worth', {
      ...{ op: 'weights', slot: 'Ring 1', category: 'Ring', on: { types: ['Ring'], apart: [] } },
      by: [{ output: 'Life', weight: 1 }],
    }),
    step('rows of their own', {
      op: 'probe',
      probes: [[boss('None')], [ring], []],
      names: ['Life', 'CombinedDPS', 'TotalEHP'],
    }),
    after('all of these'),
    step('a request nobody knows', { op: 'broken' }),
    after('the error'),
  ];
};

/** The first build, once more after 20 requests, again after the error, the other build, and the first one again. */
const LOADS = 5;
const ORDERS = {
  pob1: (): readonly Step[] => {
    const { step, tried, after } = steps('p1-cospri-coc');
    const other = steps('p1-vortex');
    return [
      tried('the passives behind a cluster jewel gone', empty('Jewel 2311')),
      tried('the jewel around them gone', empty('Jewel 7960')),
      after('the jewels'),
      tried('a notable gone', { kind: 'passive', act: 'remove', passive: 47_306 }),
      tried('a gem off and on again', ...offAndOn(1, 2, 'HeraldOfIce')),
      tried('a main skill in the group of that gem', { kind: 'main-skill', group: 1, skill: 1 }),
      tried('a new aura', newGroup('Determination')),
      tried('another main skill', { kind: 'main-skill', group: 6, skill: 1 }),
      tried('a flask off', { kind: 'flask', slot: 'Flask 3', on: 'off' }),
      ...common('p1-cospri-coc'),
      other.tried('another build', empty('Weapon 1')),
      after('another build'),
      step('the build saved after a change', { op: 'measure', changes: [ring] }),
    ];
  },
  pob2: (): readonly Step[] => {
    const { step, tried, after } = steps('p2-made-two-sets');
    const other = steps('p2-made-stages');
    // PoB counts the gems of the whole build outside of it, and warns of more groups than a character has places for.
    const nine = Array.from({ length: 9 }, () => newGroup('Fireball'));
    return [
      tried('the weapon that holds the second set gone', empty('Weapon 1 Swap')),
      after('the weapon'),
      tried('a notable gone', { kind: 'passive', act: 'remove', passive: 44_527 }),
      tried('a gem off and on again', ...offAndOn(2, 1, 'WhirlingSlash')),
      tried('a main skill in the group of that gem', { kind: 'main-skill', group: 2, skill: 1 }),
      tried('more groups than there are places', ...nine),
      after('the groups'),
      tried('another weapon set', { kind: 'weapon-sets', group: 3, sets: [2] }),
      tried('a charm off', { kind: 'flask', slot: 'Charm 1', on: 'off' }),
      ...common('p2-made-two-sets'),
      other.tried('another tree of another build', { kind: 'sets', tree: 3, config: 1 }),
      other.tried('its items', { kind: 'sets', items: 3 }),
      other.tried('its first stage', {
        ...{ kind: 'stage', tree: 1, items: 1, skills: 1, config: 1 },
      }),
      other.tried('nothing changed on it'),
      after('another build'),
      step('the build saved after a change', { op: 'measure', changes: [ring] }),
    ];
  },
} as const satisfies Readonly<Record<Vendor, () => readonly Step[]>>;

/** Checked by the engine's own decoder already; the raw door only drops the type. */
const AnswerSchema = z.custom<EngineAnswer>();
const LoadedSchema = z.object({ value: z.object({ note: z.string() }) });

/** The answers of one engine to all the steps, in their order, and how many builds it loaded for them. */
const answersOf = async (
  vendor: Vendor,
  order: readonly Step[],
  added: readonly string[],
): Promise<{ readonly answers: readonly EngineAnswer[]; readonly loads: number }> =>
  await onReal(
    vendor,
    async (_, askRaw) => {
      const answers: EngineAnswer[] = [];
      for (const { build, ask } of order) {
        answers.push(AnswerSchema.parse(await askRaw({ ...ask, xml: xmlOf(build) })));
      }
      const last = order.at(-1)?.build ?? '';
      const told = await askRaw({ op: 'list', xml: xmlOf(last), ask: { list: 'builds loaded' } });
      return { answers, loads: Number(LoadedSchema.parse(told).value.note) };
    },
    [COUNT, ...added],
  );

describe('a build PoB fell over on in a row of a probe', () => {
  it(
    'is loaded anew for the next request',
    async () => {
      const [row, loads] = await onReal(
        'pob2',
        async (_, askRaw) => {
          const xml = xmlOf('p2-made-two-sets');
          const probed = await askRaw({
            ...{ op: 'probe', xml, names: ['Life'] },
            probes: [[{ kind: 'break' }]],
          });
          const told = await askRaw({ op: 'list', xml, ask: { list: 'builds loaded' } });
          return [probed, LoadedSchema.parse(told).value.note];
        },
        [COUNT, brokenKinds()],
      );

      expect(row).toMatchObject({ ok: true, value: { rows: [{ ok: false }] } });
      expect(loads).toBe('2');
    },
    ORDER_MS,
  );
});

describe('a build that was changed and stands again', () => {
  it.concurrent.each(['pob1', 'pob2'] as const)(
    'gives each request the answer of a build loaded anew, whatever was asked before it: %s',
    async (vendor) => {
      const order = ORDERS[vendor]();
      const [held, anew] = await Promise.all([
        answersOf(vendor, order, []),
        answersOf(vendor, order, [loadAnew()]),
      ]);

      const wrong = held.answers.map((answer, at) => {
        const loaded = anew.answers[at];
        const name = order[at]?.name ?? '';
        return loaded === undefined
          ? name
          : differenceAt(ofRequest(loaded), ofRequest(answer), name);
      });
      expect(wrong.filter((each) => each !== null)).toEqual([]);
      const REFUSED = /"refused":|"ok":false/;
      const said = held.answers.map((answer) => JSON.stringify(answer));
      expect(order.flatMap(({ name }, at) => (REFUSED.test(said[at] ?? '') ? [name] : []))).toEqual(
        ['a refused change behind one that was made', 'a request nobody knows'],
      );
      expect(held.loads).toBe(LOADS);
      // The probe has three rows, the count its own load.
      expect(anew.loads).toBe(order.length + 2);
    },
    ORDER_MS,
  );
});
