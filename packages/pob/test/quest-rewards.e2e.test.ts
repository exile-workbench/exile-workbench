// @layer e2e. S40 R20, S43 R38, S45 R8: the quest rewards of PoE2 on a real PoB. They are passives of the tree since its 0.28 and facts of a character: `plan` gives none back, `compare` sees no difference in them, `load` gives a file of an older PoB those it counted.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fileOf, xmlOf } from './corpus.testkit.ts';
import { compared } from './compare.testkit.ts';
import { codeOf } from './saved.testkit.ts';
import { sharedPobs, toldOutputs, wrongOutputs, type Opened } from './pob.testkit.ts';

const POB_MS = loadScaledMs(120_000);
const shared = sharedPobs();
const TWO_SETS = 'p2-made-two-sets';
/** Those a character gets without a choice, all on the corpus build. */
const PLAIN = [9654, 14_354, 17_386, 34_570, 46_213, 48_343, 49_123, 49_308, 55_625] as const;
const COUNTED =
  '9 are counted, those without a choice and the choices its config holds, as an older Path of Building did. A new file that took none looks the same, then these numbers are too high';
const NAMES = [
  ...['Life', 'Mana', 'Spirit', 'SpiritUnreserved', 'CharmLimit', 'EnergyShield', 'TotalEHP'],
  ...['FireResistTotal', 'ColdResistTotal', 'LightningResistTotal'],
] as const;

/** The build on a tree of an earlier league, which has no passive for a reward. */
const onTree = (version: string, xml: string): string =>
  xml.replaceAll('treeVersion="1_0"', `treeVersion="${version}"`);

const numbersOf = async (pob: Opened, id: string): Promise<Readonly<Record<string, unknown>>> =>
  Object.fromEntries(await pob.outputs(id, NAMES));

/** The corpus build with these of its rewards alone, and these inputs in its config. */
const withRewards = (rewards: readonly number[], inputs: readonly string[] = []): string => {
  const plain = new Set<string>(PLAIN.map(String));
  return xmlOf(TWO_SETS)
    .replaceAll(/(?<=<Spec\b[^>]*?\bnodes=")[^"]*/gu, (nodes) =>
      [...nodes.split(',').filter((id) => !plain.has(id)), ...rewards].join(','),
    )
    .replaceAll(/<ConfigSet\b[^>]*>/gu, (set) => [set, ...inputs].join(''));
};

const LoadedSchema = z.object({ build_id: z.string() });
const loaded = async (pob: Opened, xml: string) => {
  const { text, data } = await pob.answered('load', { xml });
  return { text, id: LoadedSchema.parse(data).build_id };
};

const RespecSchema = z.object({
  plan: z.object({
    respec: z.object({
      out: z.array(z.object({ went: z.array(z.object({ id: z.number() })) })),
    }),
  }),
});

describe('a quest reward', () => {
  it(
    'is no point a plan can give back',
    async () => {
      await shared.withPob(async (pob) => {
        const { id } = await loaded(pob, xmlOf(TWO_SETS));
        const { data } = await pob.answered('plan', {
          ...{ build_id: id, points: 1, swap: 3, wait_s: 50 },
        });
        const { out } = RespecSchema.parse(data).plan.respec;
        const went = out.flatMap((each) => each.went.map((passive) => passive.id));

        expect(went.length).toBeGreaterThan(0);
        expect(went.filter((each) => PLAIN.some((reward) => reward === each))).toEqual([]);
      });
    },
    POB_MS,
  );

  it(
    'one build lacks is no difference of the trees: both stand on yours, and it is said',
    async () => {
      await shared.withPob(async (pob) => {
        const { id: his } = await loaded(pob, xmlOf(TWO_SETS));
        const { id: guide } = await loaded(pob, withRewards([9654, 14_354, 17_386]));

        const told = await compared(pob, [his, guide], {});

        expect(told.pieces).toEqual([]);
        expect(await wrongOutputs(pob, his, told.theirs)).toEqual([]);
        expect(told.text).toContain(
          'quest rewards: yours 9 of 19, theirs 3 of 19. They are facts of a character, so both columns and the tree stand on yours',
        );

        const turned = await compared(pob, [his, guide], { pieces: 'no', basis: 'theirs' });
        expect(await wrongOutputs(pob, guide, turned.mine)).toEqual([]);
        expect(turned.text).toContain('so both columns and the tree stand on theirs');
      });
    },
    POB_MS,
  );
});

describe('a tree that has no passive for a quest reward', () => {
  it.each(['0_5', '0_4'])(
    'takes no reward from the character it is put on, and nothing is broken by that: %s',
    async (version) => {
      await shared.withPob(async (pob) => {
        const { id: his } = await loaded(pob, xmlOf(TWO_SETS));
        const { id: guide, text } = await loaded(pob, onTree(version, withRewards([])));
        expect(text).toContain(
          `Quest rewards: 9 of 19 count as modifiers, the tree ${version} has no passive for them`,
        );

        const told = await compared(pob, [his, guide], {});

        expect(told.text).not.toMatch(/BREAKS/u);
        expect(told.theirs.get('Spirit')).toBe(told.mine.get('Spirit'));
        const changes = [{ kind: 'tree', from_build_id: guide }];
        const made = await pob.made('change', { build_id: his, changes });
        const numbers = await numbersOf(pob, his);
        expect(await numbersOf(pob, made)).toMatchObject({
          Spirit: numbers['Spirit'],
          CharmLimit: numbers['CharmLimit'],
        });
        // They are listed as what they are, and as nothing he typed or chose.
        const shown = await pob.answered('show', { build_id: made, part: 'config' });
        expect(shown.text).not.toContain('Eye of Hinekora');
      });
    },
    POB_MS,
  );

  const NINE = PLAIN.join(',');
  /** The text of the 0_5 build as PoB saved it, its nine rewards as blocks. */
  const savedOnOld = async (pob: Opened): Promise<string> => {
    const { id } = await loaded(pob, onTree('0_5', withRewards([])));
    const code = codeOf(await pob.answered('export', { build_id: id }));
    const xml = inflateSync(Buffer.from(code, 'base64url')).toString();
    expect(xml.match(/title="Quest reward /gu)).toHaveLength(9);
    return xml;
  };
  const asNew = (xml: string, rewards: string): string =>
    xml
      .replaceAll('treeVersion="0_5"', 'treeVersion="1_0"')
      .replace(/(<Spec\b[^>]*?\bnodes=")/u, `$1${rewards}`);

  it.each([
    ['holds the nine too', `${NINE},`],
    ['holds none', ''],
  ])(
    'and has them once when its file comes back on a tree with passives for them that %s',
    async (_, rewards) => {
      await shared.withPob(async (pob) => {
        const { id: his } = await loaded(pob, xmlOf(TWO_SETS));
        const { id, text } = await loaded(pob, asNew(await savedOnOld(pob), rewards));
        expect(await numbersOf(pob, id)).toEqual(await numbersOf(pob, his));
        expect(text).toContain('Quest rewards: 9 of the 19 on the tree are taken');
      });
    },
    POB_MS,
  );

  it(
    'and those its new tree has not taken are left out by name',
    async () => {
      await shared.withPob(async (pob) => {
        const xml = await savedOnOld(pob);
        const { id, text } = await loaded(pob, asNew(xml, '9654,34570,46213,'));
        expect((await numbersOf(pob, id))['Spirit']).toBe(42);
        const left =
          "Quest rewards: the file holds 6 more as modifiers, left out as its tree has not taken them: Gemrot Skull, Candlemass' Essence, Mysterious Vial, The Flame Core, Sisters of Garukhan, ";
        expect(text).toContain(left);
        const same = await loaded(pob, asNew(xml, `${NINE},`));
        expect(same.text).not.toContain('left out as its tree');
      });
    },
    POB_MS,
  );

  it.each([
    ...['boss > map', 'a "b" c', "a 'b' c", 'a & b', 'a &gt; b', 'a < b', 'a <b/> c', 'a / > b'],
    'a\nb',
  ])(
    'leaves a block he typed as it was, its title %j',
    async (title) => {
      const attribute = title
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
      const block = `<CustomModifierBlock title="${attribute}" enabled="true">+7 to Spirit\n+3 to Spirit</CustomModifierBlock>`;
      const TypedSchema = z.object({ config: z.object({ typed: z.array(z.unknown()) }) });
      await shared.withPob(async (pob) => {
        const { id } = await loaded(pob, onTree('0_5', withRewards([], [block])));
        const { data } = await pob.answered('show', { build_id: id, part: 'config' });
        expect(TypedSchema.parse(data).config.typed).toEqual([
          { title, enabled: true, text: '+7 to Spirit\n+3 to Spirit' },
        ]);
        expect((await numbersOf(pob, id))['Spirit']).toBe(122);
      });
    },
    POB_MS,
  );

  it.each([
    ['holds the nine too', [...PLAIN]],
    ['holds none', []],
  ])(
    'and has them once in a file of both trees whose new one %s, switched here or before the load',
    async (_, rewards) => {
      await shared.withPob(async (pob) => {
        const { id: his } = await loaded(pob, xmlOf(TWO_SETS));
        const spec = /<Spec\b[\s\S]*?<\/Spec>/u.exec(withRewards(rewards))?.[0] ?? '';
        const both = (await savedOnOld(pob)).replace(
          '</Spec>',
          `</Spec>${spec.replace('<Spec ', '<Spec title="New" ')}`,
        );
        const wanted = await numbersOf(pob, his);

        const { id: onOld } = await loaded(pob, both);
        const switched = await pob.made('change', {
          ...{ build_id: onOld, changes: [{ kind: 'sets', tree: '#2' }] },
        });
        const text = both.replace(/activeSpec="1"/u, 'activeSpec="2"');
        expect(text).not.toBe(both);
        const before = await loaded(pob, text);

        expect((await numbersOf(pob, onOld))['Spirit']).toBe(wanted['Spirit']);
        expect((await numbersOf(pob, switched))['Spirit']).toBe(wanted['Spirit']);
        expect(await numbersOf(pob, before.id)).toEqual(wanted);
      });
    },
    POB_MS,
  );

  it(
    'is no other ground when both builds hold the same ones',
    async () => {
      await shared.withPob(async (pob) => {
        const { id: his } = await loaded(pob, xmlOf(TWO_SETS));
        const { id: guide } = await loaded(pob, onTree('0_5', withRewards([])));
        const { text } = await compared(pob, [his, guide]);
        expect(text).not.toContain('quest rewards: yours');
        expect(text).toContain('The two builds stood on the same ones');
      });
    },
    POB_MS,
  );

  const TYPED = '<Input name="customMods" string="+20 to Spirit"/>';
  const box = (text: string): string =>
    `<CustomModifierBlock title="Default" enabled="true">${text}</CustomModifierBlock>`;
  it.each([
    ['no box', (xml: string) => xml, 132],
    ['an empty box', (xml: string) => xml.replace(TYPED, `${TYPED}${box('')}`), 132],
    [
      'a box in another config set',
      (xml: string) =>
        xml.replace(
          '</Config>',
          `<ConfigSet id="2" title="Other">${box('+5 to Strength')}</ConfigSet></Config>`,
        ),
      132,
    ],
    // PoB itself reads the input no more once a box has text.
    ['a box with text', (xml: string) => xml.replace(TYPED, `${TYPED}${box('+7 to Spirit')}`), 119],
  ])(
    'leaves the lines he typed in an old file: %s',
    async (_, edited, spirit) => {
      const old = onTree('0_5', withRewards([], [TYPED])).replace(
        /<CustomModifierBlock\b[\s\S]*?<\/CustomModifierBlock>/u,
        '',
      );
      await shared.withPob(async (pob) => {
        const { id } = await loaded(pob, edited(old));
        expect((await numbersOf(pob, id))['Spirit']).toBe(spirit);
      });
    },
    POB_MS,
  );

  it(
    'keeps them through a switch to another tree of the same build, and back',
    async () => {
      await shared.withPob(async (pob) => {
        const xml = xmlOf(TWO_SETS);
        const spec = /<Spec\b[\s\S]*?<\/Spec>/u.exec(withRewards([]))?.[0] ?? '';
        const both = xml.replace('</Spec>', `</Spec>${onTree('0_5', spec)}`);
        const { id } = await loaded(pob, both);
        const switched = async (from: string, tree: string): Promise<string> =>
          pob.made('change', { build_id: from, changes: [{ kind: 'sets', tree }] });

        const there = await switched(id, '#2');
        const back = await switched(there, '#1');

        const [first, away, again] = [
          await numbersOf(pob, id),
          await numbersOf(pob, there),
          await numbersOf(pob, back),
        ];
        expect(away['Spirit']).toBe(first['Spirit']);
        expect(again['Spirit']).toBe(first['Spirit']);
      });
    },
    POB_MS,
  );

  it(
    'counts each reward once, there and back again, the choices too',
    async () => {
      await shared.withPob(async (pob) => {
        const inputs = [
          '<Input name="questAct 2Valley of the TitansMedallion" string="30% increased Charm Effect Duration\n\t+1 Charm Slot"/>',
        ];
        const { id: his } = await loaded(pob, withRewards([], inputs));
        const { id: guide } = await loaded(pob, onTree('0_5', withRewards([])));
        const treeOf = async (id: string, other: string): Promise<string> =>
          pob.made('change', {
            ...{ build_id: id, changes: [{ kind: 'tree', from_build_id: other }] },
          });

        const there = await treeOf(his, guide);
        const back = await treeOf(there, his);

        expect(await numbersOf(pob, back)).toEqual(await numbersOf(pob, his));
        const [mine, away] = [await numbersOf(pob, his), await numbersOf(pob, there)];
        expect([away['Spirit'], away['CharmLimit']]).toEqual([mine['Spirit'], mine['CharmLimit']]);
        const why = await pob.answered('why', { build_id: there, output: 'Spirit' });
        expect(why.text).toContain('Gemrot Skull');
        expect(why.text).not.toContain('Quest reward Gemrot Skull');
      });
    },
    POB_MS,
  );
});

describe('a file of an older Path of Building, with no reward on its tree', () => {
  it(
    'on a tree of before 1_0 gets them too, beside the modifiers he typed',
    async () => {
      await shared.withPob(async (pob) => {
        const { id, text } = await loaded(pob, xmlOf('p2-flameblast'));
        expect(text).toContain('15 of 19 count as modifiers, the tree 0_5 has no passive for them');
        // What the older one counted.
        expect(await numbersOf(pob, id)).toMatchObject({
          ...{ Spirit: 150, Mana: 9281, CharmLimit: 2, LightningResistTotal: 61 },
        });
        const TypedSchema = z.object({
          config: z.object({ typed: z.array(z.unknown()).min(1) }),
        });
        const typedOf = async (from: string): Promise<unknown> =>
          TypedSchema.parse((await pob.answered('show', { build_id: from, part: 'config' })).data)
            .config;
        const bare = await loaded(pob, fileOf('p2-flameblast'));
        expect(await typedOf(id)).toEqual(await typedOf(bare.id));
      });
    },
    POB_MS,
  );

  it(
    'gets none under level 65, and it is said',
    async () => {
      await shared.withPob(async (pob) => {
        const low = withRewards([]).replace(/(?<=<Build\b[^>]*?\blevel=")\d+/u, '40');
        const { id, text } = await loaded(pob, low);
        expect(text).toContain(
          'Quest rewards: the file holds none and its character is under level 65, so none is counted: the numbers are too low where the character has some',
        );
        expect(Number((await numbersOf(pob, id))['Spirit'])).toBeLessThan(100);
      });
    },
    POB_MS,
  );

  it(
    'gets the rewards that one counted by default',
    async () => {
      await shared.withPob(async (pob) => {
        const { id, text } = await loaded(pob, withRewards([]));

        expect(await wrongOutputs(pob, id, toldOutputs(TWO_SETS))).toEqual([]);
        expect(text).toContain(`Quest rewards: the file holds none, ${COUNTED}`);
        const again = await loaded(pob, withRewards([]));
        expect(again.id).toBe(id);
      });
    },
    POB_MS,
  );

  it(
    'gets the choices saved in its config and not what was switched off there, and what the tree has no passive for is named',
    async () => {
      await shared.withPob(async (pob) => {
        const { id, text } = await loaded(
          pob,
          withRewards(
            [],
            [
              '<Input name="questAct 1ClearfellBeira" boolean="false"/>',
              '<Input name="questAct 2Valley of the TitansMedallion" string="30% increased Charm Effect Duration\n\t+1 Charm Slot"/>',
              '<Input name="questAct 4Eye of HinekoraTribal Medicine" string="30% increased Global Armour, Evasion and Energy Shield"/>',
              '<Input name="questAct 4Abandoned PrisonGoddess of Justice" string="30% increased Mana Recovery from Flasks"/>',
              '<Input name="questInterlude 2QimahSeven Pillars" string="+5% to all Elemental Resistances"/>',
              '<Input name="questG2_6_FragmentAltar" string="MedallionHyenaActive"/>',
            ],
          ),
        );
        expect(text).toContain(`Quest rewards: the file holds none, ${COUNTED.replace('9', '11')}`);
        expect(text).toContain(
          'Not counted, the tree has no passive for it: Interlude 2: Qimah, +5% to all Elemental Resistances',
        );
        expect(text).toContain('1 saved under a name no Path of Building reads');

        const names = ['CharmLimit', 'ColdResistTotal', 'Spirit'];
        const now = await pob.outputs(id, names);
        const whole = await pob.outputs((await loaded(pob, xmlOf(TWO_SETS))).id, names);
        expect(names.map((name) => Number(now.get(name)) - Number(whole.get(name)))).toEqual([
          ...[1, -10, 0],
        ]);
        const shown = await pob.answered('show', { build_id: id, part: 'passives' });
        expect(shown.text).toContain('30% increased Mana Recovery from Flasks');
      });
    },
    POB_MS,
  );

  it(
    'is left as it is once it holds one reward',
    async () => {
      await shared.withPob(async (pob) => {
        const { text } = await loaded(pob, withRewards([9654]));
        expect(text).not.toContain('the file holds none');
        expect(text).toContain('Quest rewards: 1 of the 19 on the tree are taken');
      });
    },
    POB_MS,
  );
});
