// @layer e2e. S42 R6, R6a: the engine request `weights` on a real PoB, against a full rebuild of the same item.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Outputs } from '../src/engine/protocol.ts';
import type { Weighed, WeightsRequest } from '../src/engine/weights-request.ts';
import {
  measuredOf,
  sharedEngine,
  withEngine,
  withItem,
  xmlOf,
  type Ask,
  type Vendor,
} from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const withShared = sharedEngine();

type Page = Exclude<Weighed, { readonly refused: unknown }>;

const BY = [
  { output: 'CombinedDPS', weight: 1 },
  { output: 'TotalEHP', weight: 0.5 },
] as const;

const TWO_SETS = 'p2-made-two-sets';
const asked = (
  xml: string,
  part: Pick<WeightsRequest, 'slot' | 'category' | 'on'>,
): WeightsRequest => ({
  ...{ op: 'weights', xml, by: BY },
  ...part,
});

const weighedOf = async (ask: Ask, request: WeightsRequest): Promise<Weighed> => {
  const answer = await ask(request);
  if (!answer.ok) {
    throw new Error(`${answer.code}: ${answer.message}`);
  }
  return answer.value;
};

const pageOf = async (ask: Ask, request: WeightsRequest): Promise<Page> => {
  const value = await weighedOf(ask, request);
  if ('refused' in value) {
    throw new Error(`${value.refused.code}: ${value.refused.message}`);
  }
  return value;
};

/** Every page of a category, one after the other. */
const pagesOf = async (ask: Ask, request: WeightsRequest): Promise<readonly Page[]> => {
  const pages = [await pageOf(ask, request)];
  for (let last = pages[0]?.last ?? null; last !== null; last = pages.at(-1)?.last ?? null) {
    pages.push(await pageOf(ask, { ...request, after: last }));
  }
  return pages;
};

const gains = ({ lines }: Page): readonly number[] => lines.map(({ gain }) => gain);

const outputsOf = async (ask: Ask, xml: string): Promise<Outputs> =>
  measuredOf(await ask({ op: 'measure', xml, changes: [] })).outputs;

const scoreOf = (base: Outputs, now: Outputs): number =>
  BY.reduce((sum, { output, weight }) => {
    const [from, to] = [Number(base.get(output)), Number(now.get(output))];
    return sum + (weight * (to - from)) / Math.abs(from);
  }, 0);

type Rebuilt = {
  readonly own: string;
  /** The build that wears the item: another one when the item takes the other hand's away. */
  readonly wearing: string;
  readonly slot: string;
  readonly base: string;
  readonly line: string;
};

/** What a line gives on the blank base by a load and a full rebuild of the build that wears it. */
const rebuiltGain = async (
  ask: Ask,
  { own, wearing, slot, base, line }: Rebuilt,
): Promise<number> => {
  const blank = `Rarity: RARE\nBlank\n${base}\nImplicits: 0`;
  const worn = await outputsOf(ask, own);
  const bare = await outputsOf(ask, withItem(wearing, { slot, text: blank }));
  const lined = await outputsOf(ask, withItem(wearing, { slot, text: `${blank}\n${line}` }));
  return scoreOf(worn, lined) - scoreOf(worn, bare);
};

const onEmpty = async (vendor: Vendor, request: WeightsRequest, on = withShared): Promise<Page> =>
  await on(vendor, async (ask) => await pageOf(ask, request));

describe('an empty slot', () => {
  it(
    'is weighed on the best base the character can wear, the same in two processes',
    async () => {
      const gloves = asked(xmlOf(TWO_SETS), {
        ...{ slot: 'Gloves', category: 'Gloves' },
        on: { types: ['Gloves'], apart: [] },
      });
      const dagger = asked(xmlOf('p1-vortex'), {
        ...{ slot: 'Weapon 1 Swap', category: 'Dagger' },
        on: { types: ['Dagger'], apart: ['Dagger: Rune Dagger'] },
      });

      const onDagger = await onEmpty('pob1', dagger);
      const onGloves = await onEmpty('pob2', gloves);

      // Level 88 with 52 Strength, 90 Dexterity, 32 Intelligence; level 99 with 207, 135, 430.
      expect(onGloves.base).toBe('Cultist Gauntlets');
      expect(onDagger.base).toBe('Pneumatic Dagger');
      expect(onGloves.lines).toHaveLength(20);
      expect(await onEmpty('pob2', gloves, withEngine)).toEqual(onGloves);
      expect(await onEmpty('pob1', dagger, withEngine)).toEqual(onDagger);
    },
    4 * ENGINE_MS,
  );
});

describe('the weights of PoE2', () => {
  it(
    'equal a full rebuild line by line, come in pages by trade id, and give 0 for a line that gives nothing',
    async () => {
      await withShared('pob2', async (ask) => {
        const xml = xmlOf(TWO_SETS);
        const body = { slot: 'Body Armour', base: 'Adorned Coat' };
        const pages = await pagesOf(
          ask,
          asked(xml, { slot: body.slot, category: 'Chest', on: { base: body.base } }),
        );
        const lines = pages.flatMap((page) => page.lines);
        const ids = lines.map(({ id }) => id);
        const line = (id: string) => lines.find((each) => each.id === id);

        expect(pages.map((page) => page.lines.length)).toEqual([
          ...[20, 20, 20, 20, 20, 20, 20, 20],
          19,
        ]);
        expect(ids).toEqual([...new Set(ids)].toSorted((a, b) => (a < b ? -1 : 1)));
        expect(ids.filter((id) => id.startsWith('rune.'))).toEqual([]);

        // Its value as the site counts it is below 0 and its gain is not: the weight will be below 0.
        const critical = line('explicit.stat_4270096386');
        expect(critical).toMatchObject({
          ...{ text: 'Hits have 21% reduced Critical Hit Chance against you', value: -21 },
        });
        for (const each of [critical, line('explicit.stat_2231156303')]) {
          const real = await rebuiltGain(ask, {
            ...{ own: xml, wearing: xml, ...body, line: each?.text ?? '' },
          });
          expect(real).toBeGreaterThan(0);
          expect(each?.gain).toBeCloseTo(real, 9);
        }
        expect(line('explicit.stat_3639275092')).toMatchObject({
          ...{ text: '25% reduced Attribute Requirements', value: -25, gain: 0, understood: true },
        });

        // PoB's parser does not read this one: its 0 is marked as no measured one.
        const unread = line('explicit.stat_3482326075');
        expect(unread).toMatchObject({ value: 32, gain: 0, understood: false });
        expect(critical?.understood).toBe(true);
        expect(lines.filter(({ understood }) => !understood)).toHaveLength(12);
        const text = `Rarity: RARE\nBlank\n${body.base}\nImplicits: 0\n${unread?.text ?? ''}`;
        await expect(
          ask({ op: 'read-listing', xml, slot: body.slot, from: { text } }),
        ).resolves.toMatchObject({
          value: { notRead: ['Remnants can be collected from 32% further away'] },
        });
      });
    },
    2 * ENGINE_MS,
  );

  it(
    'weigh the weapon set the main skill runs on, a jewel, nothing for a flask or a charm that is off, and refuse what cannot be weighed',
    async () => {
      await withShared('pob2', async (ask) => {
        const xml = xmlOf(TWO_SETS);
        const spear = { slot: 'Weapon 1 Swap', category: 'Spear', on: { base: 'Grand Spear' } };
        const onSet2 = measuredOf(
          await ask({
            ...{ op: 'measure', xml },
            changes: [{ kind: 'main-skill', group: 2, skill: 1 }],
          }),
        );

        expect(onSet2.facts.mainSkill?.weaponSet).toBe(2);
        expect(Math.max(...gains(await pageOf(ask, asked(onSet2.xml, spear))))).toBeGreaterThan(0);
        expect(new Set(gains(await pageOf(ask, asked(xml, spear))))).toEqual(new Set([0]));

        const charm = await pageOf(
          ask,
          asked(xml, { slot: 'Charm 1', category: 'Charm', on: { base: 'Staunching Charm' } }),
        );
        const flask = await pageOf(
          ask,
          asked(xml, {
            ...{ slot: 'Flask 1', category: 'LifeFlask' },
            on: { types: ['Flask: Life'], apart: [] },
          }),
        );
        expect([charm.lines.length, charm.last, flask.lines.length]).toEqual([16, null, 8]);
        expect(flask.base).toBe('Ultimate Life Flask');
        expect(new Set([...gains(charm), ...gains(flask)])).toEqual(new Set([0]));

        const jewel = await pageOf(
          ask,
          asked(xmlOf('p2-flameblast'), {
            ...{ slot: 'Jewel 7960', category: 'BaseJewel', on: { base: 'Diamond' } },
          }),
        );
        const lightning = jewel.lines.find(({ id }) => id === 'enchant.stat_1671376347');
        expect(lightning).toMatchObject({ text: '+8% to Lightning Resistance', value: 8 });
        expect(lightning?.gain).toBeGreaterThan(0);

        const ring = asked(xmlOf(TWO_SETS), {
          ...{ slot: 'Ring 1', category: 'Ring', on: { base: 'Iron Ring' } },
        });
        const refusals: readonly WeightsRequest[] = [
          { ...ring, slot: 'Nose' },
          { ...ring, category: 'Nose' },
          { ...ring, on: { base: 'Nose Ring' } },
          { ...ring, on: { types: ['Nose'], apart: [] } },
          { ...ring, by: [{ output: 'FullDPS', weight: 1 }] },
          { ...ring, by: [{ output: 'SpellSuppressionChance', weight: 1 }] },
        ];

        const said: string[] = [];
        for (const request of refusals) {
          const value = await weighedOf(ask, request);
          said.push(
            'refused' in value ? `${value.refused.code}: ${value.refused.message}` : 'taken',
          );
        }

        expect(said).toEqual([
          'unknown-slot: the build has no slot Nose',
          "bad-arguments: PoB's QueryMods.lua lists no line for Nose",
          'unknown-item: PoB has no base Nose Ring',
          'does-not-fit: PoB has no base of Nose that fits Ring 1 and can be worn today',
          'bad-arguments: no line can be weighed by FullDPS: it is not computed in this build',
          'bad-arguments: no line can be weighed by SpellSuppressionChance: it is 0 in this build',
        ]);
        expect((await pageOf(ask, ring)).base).toBe('Iron Ring');
      });
    },
    ENGINE_MS,
  );
});

describe('the weights of PoE1', () => {
  it(
    'name the lines that grant a skill, which are not weighed',
    async () => {
      const pages = await withShared('pob1', async (ask) =>
        pagesOf(
          ask,
          asked(xmlOf('p1-vortex'), {
            ...{ slot: 'Amulet', category: 'Amulet' },
            on: { types: ['Amulet'], apart: [] },
          }),
        ),
      );

      expect(pages.flatMap(({ skipped }) => skipped)).toContain('explicit.stat_1468606528');
      const weighed = pages.flatMap(({ lines }) => lines.map(({ id }) => id));
      expect(weighed).not.toContain('explicit.stat_1468606528');
    },
    2 * ENGINE_MS,
  );

  it(
    'take the shield away from a two-handed weapon, and equal a full rebuild without it',
    async () => {
      await withShared('pob1', async (ask) => {
        const xml = xmlOf('p1-vortex');
        const pages = await pagesOf(
          ask,
          asked(xml, {
            ...{ slot: 'Weapon 1', category: 'Staff' },
            on: { types: ['Staff'], apart: ['Staff: Warstaff'] },
          }),
        );
        const base = pages[0]?.base ?? '';
        const lines = pages.flatMap((page) => page.lines);
        const cold = lines.find(({ id }) => id === 'explicit.stat_2254480358');

        // The build wears a wand and a shield. The real state has no shield, so it is taken off by hand.
        const noShield = xml.replaceAll(/<Slot [^>]*>/g, (tag) =>
          tag.includes('name="Weapon 2"') ? tag.replace(/itemId="\d+"/, 'itemId="0"') : tag,
        );
        expect(noShield).not.toBe(xml);
        expect(base).toBe('Battery Staff');
        expect(cold?.text).toBe('+3 to Level of all Cold Spell Skill Gems');
        const real = await rebuiltGain(ask, {
          ...{ own: xml, wearing: noShield, slot: 'Weapon 1', base, line: cold?.text ?? '' },
        });
        expect(cold?.gain).toBeCloseTo(real, 9);
        // PoB 1 keeps the sign of a line beside its range.
        expect(lines.find(({ id }) => id === 'explicit.stat_3639275092')?.value).toBe(-25);
      });
    },
    2 * ENGINE_MS,
  );
});
