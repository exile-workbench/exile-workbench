// @layer e2e. The engine request `weights` for a build with a Squire: his numbers behind a slot of the character and of his own, against the same item put on by `measure`, and the lines of a shield.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { WeightsRequest } from '../src/engine/weights-request.ts';
import { measuredOf, sharedEngine, type Ask } from './corpus.testkit.ts';
import { put } from './kinds-items.testkit.ts';
import { noGearXml, otherMainXml, squireXml } from './squire.testkit.ts';
import { pageOf, pagesOf, refusedOf } from './weights.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();

const HIS_DAMAGE = 'Squire.CombinedDPS';
const SCEPTRE = { slot: 'Weapon 1 Swap', category: 'Sceptre', base: 'Clasped Sceptre' } as const;
const HIS_GLOVES = { slot: 'Squire Gloves', category: 'Gloves', base: 'Knightly Mitts' } as const;
const SHIELD = {
  ...{ slot: 'Weapon 2 Swap', category: 'TowerShield', base: 'Fortress Tower Shield' },
} as const;

type Place = { readonly slot: string; readonly category: string; readonly base: string };

const asked = (
  xml: string,
  { slot, category, base }: Place,
  output = HIS_DAMAGE,
): WeightsRequest => ({
  ...{ op: 'weights', xml, slot, category, on: { base }, by: [{ output, weight: 1 }] },
});

const linesOf = async (ask: Ask, request: WeightsRequest) =>
  (await pagesOf(ask, request)).flatMap(({ lines }) => lines);

/** What a line gives by the rebuild `measure` makes: the share of `output` between the item with it and without. */
const measuredGain = async (
  ask: Ask,
  { xml, place, output }: { readonly xml: string; readonly place: Place; readonly output: string },
  line: string,
): Promise<number> => {
  const outputWith = async (text: string | null): Promise<number> => {
    const changes = text === null ? [] : [put(place.slot, text)];
    const { outputs } = measuredOf(await ask({ op: 'measure', xml, changes }));
    return Number(outputs.get(output));
  };
  const blank = `Rarity: RARE\nBlank\n${place.base}`;
  const [own, bare, lined] = [
    await outputWith(null),
    await outputWith(blank),
    await outputWith(`${blank}\n${line}`),
  ];
  return (lined - bare) / own;
};

describe("the Squire's numbers", () => {
  it.each([
    ['he is the main skill', squireXml],
    ['another skill is the main one', otherMainXml],
  ] as const)(
    'weigh the lines of the character for the allies in his Presence while %s',
    async (_, xmlOf) => {
      await onEngine('pob2', async (ask) => {
        const xml = xmlOf();
        const lines = await linesOf(ask, asked(xml, SCEPTRE));

        const allies = lines.find(({ id }) => id === 'explicit.stat_1798257884');
        expect(allies?.text).toContain('Allies in your Presence deal');
        expect(allies?.gain).toBeGreaterThan(0);
        const place = { xml, place: SCEPTRE, output: HIS_DAMAGE };
        expect(allies?.gain).toBeCloseTo(await measuredGain(ask, place, allies?.text ?? ''), 9);
      });
    },
    ENGINE_MS,
  );

  it(
    'stand in one score beside a number of the character',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = otherMainXml();
        const his = await linesOf(ask, asked(xml, SCEPTRE));
        const own = await linesOf(ask, asked(xml, SCEPTRE, 'Str'));
        const by = [HIS_DAMAGE, 'Str'].map((output) => ({ output, weight: 1 }));
        const both = await linesOf(ask, { ...asked(xml, SCEPTRE), by });

        expect(Math.max(...own.map(({ gain }) => gain))).toBeGreaterThan(0);
        for (const [i, { gain }] of both.entries()) {
          expect(gain).toBeCloseTo((his[i]?.gain ?? 0) + (own[i]?.gain ?? 0), 9);
        }
      });
    },
    ENGINE_MS,
  );

  it.each([
    ['life', 'Squire.Life', 'explicit.stat_3299347043', squireXml],
    ['damage', HIS_DAMAGE, 'explicit.stat_3032590688', otherMainXml],
  ] as const)(
    'weigh a slot of his own by his %s, on the item in his set',
    async (...row) => {
      const [, output, id, xmlOf] = row;
      await onEngine('pob2', async (ask) => {
        const xml = xmlOf();
        const lines = await linesOf(ask, asked(xml, HIS_GLOVES, output));

        const line = lines.find((each) => each.id === id);
        expect(line?.gain).toBeGreaterThan(0);
        const place = { xml, place: HIS_GLOVES, output };
        expect(line?.gain).toBeCloseTo(await measuredGain(ask, place, line?.text ?? ''), 9);
      });
    },
    ENGINE_MS,
  );
});

describe('an empty slot of the Squire', () => {
  it(
    'is weighed on a base of his level, one below the level of the character',
    async () => {
      const bases = await onEngine('pob2', async (ask) => {
        const at = async (level: number, slot: string) => {
          const xml = squireXml().replace(' level="96" main', ` level="${String(level)}" main`);
          const on = { types: ['Gloves'], apart: [] } as const;
          const page = await pageOf(ask, { ...asked(xml, HIS_GLOVES), slot, on });
          return page.base;
        };
        return [
          await at(80, 'Gloves'),
          await at(80, HIS_GLOVES.slot),
          await at(81, HIS_GLOVES.slot),
        ];
      });

      // The best gloves ask for level 80, the next ones for 75.
      expect(bases[1]).toBe('Barbed Bracers');
      expect(bases[2]).not.toBe(bases[1]);
    },
    ENGINE_MS,
  );

  it(
    'takes no weapon he cannot use, and nothing is weighed for one with no gear',
    async () => {
      const [bow, none] = await onEngine('pob2', async (ask) => {
        const xml = squireXml();
        const hand = { slot: 'Squire Weapon 1', category: 'Bow', base: '' };
        const on = { types: ['Bow'], apart: [] } as const;
        return [
          await refusedOf(ask, { ...asked(xml, hand), on }),
          await refusedOf(ask, asked(noGearXml(), HIS_GLOVES)),
        ];
      });

      expect(bow).toBe(
        'does-not-fit: PoB has no base of Bow that fits Squire Weapon 1 and can be worn today',
      );
      expect(none).toContain('the build gives the Squire no gear of his own');
    },
    ENGINE_MS,
  );
});

describe("the lines PoB's file lacks", () => {
  it(
    'of a shield are there, and weigh what a rebuild says',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = squireXml();
        const lines = await linesOf(ask, asked(xml, SHIELD, 'TotalEHP'));

        const texts = lines.map(({ text }) => text.replaceAll(/\d+/gu, '#'));
        expect(texts).toContain('+# to maximum Life');
        expect(texts).toContain('#% increased Block chance');
        expect(texts).toContain('#% increased Armour');
        // PoB's one tower shield of no attribute would let these in: every other one is of Strength.
        expect(texts.filter((text) => /Energy Shield|Evasion|Parried/u.test(text))).toEqual([]);
        const life = lines.find(({ id }) => id === 'explicit.stat_3299347043');
        expect(life?.gain).toBeGreaterThan(0);
        const place = { xml, place: SHIELD, output: 'TotalEHP' };
        expect(life?.gain).toBeCloseTo(await measuredGain(ask, place, life?.text ?? ''), 9);
      });
    },
    ENGINE_MS,
  );

  it(
    'of a quarterstaff stand beside the few an essence gives',
    async () => {
      await onEngine('pob2', async (ask) => {
        const staff = {
          ...{ slot: 'Squire Weapon 1', category: 'Quarterstaff', base: 'Bolting Quarterstaff' },
        };
        const lines = await linesOf(ask, asked(squireXml(), staff));

        const physical = lines.find(({ id }) => id === 'explicit.stat_1509134228');
        expect(physical?.text).toMatch(/^\d+% increased Physical Damage$/u);
        expect(physical?.gain).toBeGreaterThan(0);
        expect(lines.map(({ text }) => text)).toContain('Gain 29% of Damage as Extra Fire Damage');
      });
    },
    ENGINE_MS,
  );

  it(
    'as those of its five kinds of item are found, and no slot of another kind is moved by them',
    async () => {
      await onEngine('pob2', async (ask) => {
        const xml = squireXml();
        const before = await pageOf(ask, asked(xml, HIS_GLOVES));
        const said: string[] = [];
        // Every other row has its lines in the file: slots.test.ts.
        for (const category of ['TowerShield', 'Targe', 'CrestShield', 'Buckler', 'Quarterstaff']) {
          // The lines are looked up before the slot.
          const why = await refusedOf(ask, asked(xml, { slot: 'Nose', category, base: 'Any' }));
          said.push(...(why === 'unknown-slot: the build has no slot Nose' ? [] : [why]));
        }

        expect(said).toEqual([]);
        expect(await pageOf(ask, asked(xml, HIS_GLOVES))).toEqual(before);
      });
    },
    ENGINE_MS,
  );
});
