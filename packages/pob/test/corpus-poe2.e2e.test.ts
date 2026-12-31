// @layer e2e. The engine child on the PoE2 corpus: numbers, facts, changes, the stored save, refusals.
import { join } from 'node:path';
import { fakeClock, loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createEngines } from '../src/engine/engine.ts';
import { createNodeStart } from '../src/engine/node-process.ts';
import {
  compareBuilds,
  compareCases,
  compareStored,
  expectedOutputs,
  measuredOf,
  outputDifferences,
  plainBuilds,
  sharedEngine,
  withItem,
  xmlOf,
} from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withShared = sharedEngine('real');
/** Its engines make no change: they read what the others stored. */
const withReader = sharedEngine('real');

/** Each build with the number of its cases the engine has a change for. */
const CASES = [
  ['p2-flameblast', 1],
  ['p2-made-two-sets', 4],
  ['p2-made-stages', 9],
] as const;

// Six rolled or fixed lines under four rune lines: PoB 2 counts the rune lines when it saves the rolls, not when it reads them.
const RUNED_ARMOUR = `Rarity: RARE
Corpus Coat
Armoured Vest
Quality: 20
Sockets: S S
Rune: Greater Body Rune
Rune: Greater Desert Rune
Implicits: 4
{enchant}{rune}+60 to maximum Life
{enchant}{rune}Bonded: +40 to maximum Life
{enchant}{rune}Bonded: +40 to maximum Mana
{enchant}{rune}+18% to Fire Resistance
{range:0.9}+(60-100) to maximum Life
80% increased Evasion Rating
Gain Deflection Rating equal to 20% of Evasion Rating
+30% to Cold Resistance
{range:0.1}+(20-40)% to Lightning Resistance
{range:0.2}+(10-30) to Strength`;

// From PoB's own database of uniques, each line at another roll than the middle one.
const BLACKHEART = `Rarity: UNIQUE
Blackheart
Iron Ring
Implicits: 1
Adds 1 to 4 Physical Damage to Attacks
{range:0}(3-6) Life Regeneration per second
{range:0.333333}Adds (4-6) to (8-10) Chaos Damage to Attacks
{range:0.9}+(10-20)% of Armour also applies to Chaos Damage
25% chance to Intimidate Enemies for 4 seconds on Hit`;

const THIEFS_TORMENT = `Rarity: UNIQUE
Thief's Torment
Prismatic Ring
Implicits: 0
Can't use other Rings`;
const THE_ADORNED = `Rarity: UNIQUE
The Adorned
Diamond
Limited to: 1
Implicits: 0
100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels`;
const NO_CHARM_BELT = `Rarity: RARE
Corpus Strap
Rawhide Belt
Implicits: 0
+60 to maximum Life`;

const containing = (text: string): unknown => expect.stringContaining(text);
const someLines = (): unknown => expect.any(Array);

/** The parent of production over real engines. The first `kills` processes end as soon as they hold a request. */
const parent = (kills: number) => {
  const time = fakeClock();
  const vendor = (name: string): string => join(import.meta.dirname, '../../../vendor', name);
  const child = join(import.meta.dirname, '../src/engine/child.ts');
  // `fork` is `spawn` with these arguments: spawnTracked fails a test that leaves a child.
  const start = createNodeStart(child, (file, args, options) =>
    spawnTracked(process.execPath, [file, ...args], options),
  );
  let left = kills;
  return createEngines({
    start: (dir, events) => {
      const engine = start(dir, events);
      return {
        ...engine,
        send: (message) => {
          engine.send(message);
          left -= 1;
          if (left >= 0) {
            engine.kill();
          }
        },
      };
    },
    clock: { monoMs: time.clock.now, setTimer: time.clock.setTimer },
    log: { warn: () => undefined },
    dirs: { poe1: vendor('pob1'), poe2: vendor('pob2') },
  });
};

// Side by side, each case on an engine nobody else holds.
describe.concurrent('the PoE2 corpus', () => {
  it(
    'every output of every build equals its expected file',
    async ({ expect }) => {
      expect(CASES.map(([id]) => id)).toEqual(plainBuilds('pob2').map(({ id }) => id));
      expect(await compareBuilds(withShared, 'pob2')).toEqual({ builds: 3, wrong: [] });
    },
    ENGINE_MS,
  );

  it.for(CASES)(
    'every change of %s equals its corpus case, and its stored XML reads the same in another engine',
    { timeout: 2 * ENGINE_MS },
    async ([id, count], { expect }) => {
      const { stored, wrong } = await compareCases(withShared, id);

      expect(wrong).toEqual([]);
      expect(stored).toHaveLength(count);
      expect(await compareStored(withReader, 'pob2', stored)).toEqual([]);
    },
  );

  it(
    'a save keeps the rolls of an item with runes and of a unique',
    async ({ expect }) => {
      const runed = withItem(xmlOf('p2-made-two-sets'), {
        slot: 'Body Armour',
        text: RUNED_ARMOUR,
      });
      const xml = withItem(runed, { slot: 'Ring 1', text: BLACKHEART });
      const changes = [{ kind: 'config', option: 'enemyIsBoss', value: 'None' }] as const;
      const changed = await withShared('pob2', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml, changes })),
      );
      const again = await withReader('pob2', async (ask) =>
        measuredOf(await ask({ op: 'measure', xml: changed.xml, changes: [] })),
      );
      const lines = changed.facts.items.flatMap((item) => item.lines.map((line) => line.text));

      expect(lines).toEqual(
        expect.arrayContaining([
          '+96 to maximum Life',
          '+22% to Lightning Resistance',
          '+14 to Strength',
          '3 Life Regeneration per second',
          '+19% of Armour also applies to Chaos Damage',
        ]),
      );
      expect(again.facts.items).toEqual(changed.facts.items);
      expect(outputDifferences(changed.outputs, again.outputs)).toEqual([]);
    },
    2 * ENGINE_MS,
  );

  it(
    'names the skill it measured, its weapon set, the skills of both sets and the active stage',
    async ({ expect }) => {
      await withShared('pob2', async (ask) => {
        const twoSets = measuredOf(
          await ask({
            op: 'measure',
            xml: xmlOf('p2-made-two-sets'),
            changes: [{ kind: 'main-skill', group: 2, skill: 1 }],
          }),
        ).facts;
        const stages = measuredOf(
          await ask({
            op: 'measure',
            xml: xmlOf('p2-made-stages'),
            changes: [{ kind: 'main-skill', group: 1, skill: 2 }],
          }),
        ).facts;

        expect(twoSets.mainSkill).toMatchObject({ name: 'Whirling Slash', weaponSet: 2 });
        expect(twoSets.skillGroups.slice(0, 2)).toMatchObject([
          { skills: ['Lightning Arrow'], weaponSets: [1], grantedBy: null },
          { skills: ['Whirling Slash'], weaponSets: [2], grantedBy: null },
        ]);
        expect(stages.mainSkill).toMatchObject({ group: 1, name: 'Ice Shot' });
        expect(stages.skillGroups[0]).toMatchObject({
          skills: ['Lightning Arrow', 'Ice Shot'],
          mainActiveSkill: 2,
        });
        expect(stages.sets.trees).toEqual({
          active: 2,
          all: [
            { id: 1, title: 'Campaign' },
            { id: 2, title: 'Maps' },
            { id: 3, title: 'Endgame' },
          ],
        });
        expect(stages.flasks).toMatchObject([
          { slot: 'Charm 1', kind: 'charm', on: true },
          { slot: 'Flask 1', kind: 'flask', on: true },
        ]);
      });
    },
    ENGINE_MS,
  );

  it(
    'an item that gives nothing says what forbids it or which limit it is over',
    async ({ expect }) => {
      await withShared('pob2', async (ask) => {
        const items = async (xml: string) =>
          measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts.items.filter(
            (item) => item.useCause !== null,
          );
        const ring = withItem(xmlOf('p2-flameblast'), { slot: 'Ring 1', text: THIEFS_TORMENT });
        const jewels = withItem(ring, { slot: 'Jewel 54127', text: THE_ADORNED });
        const belt = withItem(xmlOf('p2-made-stages'), { slot: 'Belt', text: NO_CHARM_BELT });

        expect(await items(jewels)).toMatchObject([
          { slot: 'Ring 2', use: 'disabled', useCause: "Thief's Torment" },
          { name: 'The Adorned', use: 'over-limit', useCause: 'The Adorned, limited to 1' },
        ]);
        expect(await items(belt)).toMatchObject([
          { slot: 'Charm 1', use: 'over-limit', useCause: 'charms, limited to 0' },
        ]);
      });
    },
    ENGINE_MS,
  );

  it(
    'a probe reads each row from a fresh load, a refused row stops no other and names the list that lacks the set',
    async ({ expect }) => {
      const id = 'p2-made-two-sets';
      const names = ['TotalEHP', 'ColdMaximumHitTaken', 'NoSuchOutput'];
      const boss = (value: string) => [{ kind: 'config', option: 'enemyIsBoss', value }] as const;
      const probes = [boss('Uber'), boss('Nobody'), boss('None'), []];
      const want = (caseId?: string) => {
        const all = expectedOutputs(id, caseId);
        return new Map(names.filter((n) => all.has(n)).map((n) => [n, all.get(n)]));
      };
      const sets = (['tree', 'items', 'skills', 'config'] as const).map(
        (list) => [{ kind: 'sets', [list]: 9 }] as const,
      );
      const { bosses, noSets } = await withShared('pob2', async (ask) => ({
        bosses: await ask({ op: 'probe', xml: xmlOf(id), probes, names }),
        noSets: await ask({ op: 'probe', xml: xmlOf('p2-made-stages'), probes: sets, names }),
      }));

      expect(noSets.ok ? noSets.value.rows : noSets).toEqual([
        { ok: false, message: 'the build has no tree set 9' },
        { ok: false, message: 'the build has no items set 9' },
        { ok: false, message: 'the build has no skills set 9' },
        { ok: false, message: 'the build has no config set 9' },
      ]);
      expect(bosses).toEqual({
        ok: true,
        value: {
          base: want(),
          rows: [
            { ok: true, outputs: want('boss Uber') },
            { ok: false, message: 'the config option enemyIsBoss has no choice Nobody' },
            { ok: true, outputs: want('boss None') },
            { ok: true, outputs: want() },
          ],
        },
      });
    },
    ENGINE_MS,
  );

  it(
    'a file PoB refuses answers why and no number of the build before it',
    async ({ expect }) => {
      await withShared('pob2', async (ask, askRaw) => {
        const good = xmlOf('p2-made-two-sets');
        const measure = async (xml: string) => await ask({ op: 'measure', xml, changes: [] });
        const refused = (message: string) => ({
          ok: false,
          code: 'refused-by-pob',
          message: containing(message),
          printed: someLines(),
        });
        measuredOf(await measure(good));

        expect(await measure(xmlOf('p1-vortex'))).toEqual(
          refused("'PathOfBuilding2' root element"),
        );
        expect(await measure(good.slice(0, 3000))).toEqual(refused(''));
        expect(await measure(good.replace('targetVersion="0_1"', 'targetVersion="9_9"'))).toEqual(
          refused('target version'),
        );
        // An error of PoB's own Lua inside the load.
        expect(await measure(good.replace('<ConfigSet id="1"', '<ConfigSet no="1"'))).toEqual(
          refused("In 'OnFrame'"),
        );
        // A request our types cannot hold: the engine's own defect, with PoB's last lines.
        expect(await askRaw({ op: 'measure', xml: good, changes: [{ kind: 'x' }] })).toEqual({
          ok: false,
          code: 'bug',
          message: containing('unknown kind of change: x'),
          printed: someLines(),
        });
        const after = measuredOf(await measure(good));
        expect(outputDifferences(expectedOutputs('p2-made-two-sets'), after.outputs)).toEqual([]);

        const unknownTree = good.replaceAll('treeVersion="1_0"', 'treeVersion="99_9"');
        expect(await measure(unknownTree)).toEqual(refused('Unknown Passive Tree Version'));
        // The next good build is read as itself, never answered with the numbers of one before.
        const next = measuredOf(await measure(xmlOf('p2-flameblast')));
        expect(outputDifferences(expectedOutputs('p2-flameblast'), next.outputs)).toEqual([]);
      });
    },
    ENGINE_MS,
  );

  it(
    'text with Cyrillic and umlauts and a save over 20 MB come back whole',
    async ({ expect }) => {
      const notes = 'Відьма, Björn – 1\n'.repeat(1_000_000);
      const xml = xmlOf('p2-made-two-sets')
        .replace(/<Notes>[^<]*<\/Notes>/, () => `<Notes>${notes}</Notes>`)
        .replace('<ConfigSet id="1">', '<ConfigSet id="1" title="Етап ö">')
        .replace('Corpus Band', 'Corpus Bänd');
      const { facts, ...value } = await withShared('pob2', async (ask) =>
        measuredOf(
          await ask({
            op: 'measure',
            xml,
            changes: [{ kind: 'config', option: 'enemyIsBoss', value: 'None' }],
          }),
        ),
      );

      expect(Buffer.byteLength(value.xml)).toBeGreaterThan(20 * 1024 * 1024);
      expect(value.xml.split('Відьма, Björn – 1\n')).toHaveLength(1_000_001);
      expect(facts.sets.config.all).toEqual([{ id: 1, title: 'Етап ö' }]);
      expect(facts.items.find((item) => item.slot === 'Ring 1')?.name).toBe('Corpus Bänd');
    },
    ENGINE_MS,
  );

  it(
    'names the passives the tree does not know, and lists the config options',
    async ({ expect }) => {
      await withShared('pob2', async (ask) => {
        const xml = xmlOf('p2-flameblast').replace('nodes="', 'nodes="2,1,');
        const { passives } = measuredOf(await ask({ op: 'measure', xml, changes: [] })).facts;
        const options = await ask({ op: 'options' });

        expect(passives.unknown).toEqual([1, 2]);
        expect(passives.asked).toHaveLength(133);
        expect(passives.allocated).toHaveLength(131);
        expect(options).toMatchObject({ ok: true });
        expect(options.ok ? options.value : []).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'enemyIsBoss',
              section: 'Enemy Stats',
              type: 'list',
              defaultValue: 'Pinnacle',
              defaultPlaceholder: null,
            }),
            expect.objectContaining({ name: 'buffOnslaught', type: 'check', defaultValue: null }),
            expect.objectContaining({ name: 'enemySpeed', defaultPlaceholder: 700 }),
          ]),
        );
      });
    },
    ENGINE_MS,
  );
});

// Alone: its engines end with their test, and at that end the child guard ends those of every test beside it.
describe('the parent of real engines', () => {
  it(
    'a killed engine leaves the lines PoB printed, a refused file costs the next build nothing',
    async () => {
      const engines = parent(2);
      const measure = async (xml: string) =>
        await engines.ask(
          'poe2',
          { op: 'measure', xml, changes: [] },
          { signal: new AbortController().signal },
        );
      const good = xmlOf('p2-made-two-sets');

      const printed: unknown = expect.arrayContaining(['Loading main script...', 'Rares loaded']);
      expect(await measure(good)).toMatchObject({ ok: false, code: 'engine-died', printed });
      expect(await measure(good.replaceAll('treeVersion="1_0"', 'treeVersion="99_9"'))).toEqual({
        ok: false,
        code: 'refused-by-pob',
        message: containing('Unknown Passive Tree Version'),
        printed: someLines(),
      });
      const answer = await measure(good);
      expect(
        outputDifferences(
          expectedOutputs('p2-made-two-sets'),
          answer.ok && 'outputs' in answer.value ? answer.value.outputs : new Map(),
        ),
      ).toEqual([]);
      await engines.stop();
    },
    2 * ENGINE_MS,
  );
});
