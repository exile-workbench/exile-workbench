// @layer e2e. The commands on a build with a Squire: what `load`, `show`, `try` and `price` say of him, and what a build without him does not say.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { xmlOf } from './corpus.testkit.ts';
import { openMarket } from './market-parts.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';
import {
  noGearInSumXml,
  noGearXml,
  normalItem,
  otherMainXml,
  PLAIN_GLOVES,
  squireXml,
} from './squire.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const { withPob } = sharedPobs();

const sectionOf = (text: string, title: string): readonly string[] => {
  const [, after = ''] = text.split(`${title}:\n`);
  return (after.split('\n\n')[0] ?? '').split('\n');
};

const HIS = "The Squire, apart from the character's own numbers";

describe('load', () => {
  it(
    "shows his damage, his pool and what his numbers stand on, apart from the character's",
    async () => {
      const { text } = await withPob(async (pob) => pob.answered('load', { xml: squireXml() }));

      expect(sectionOf(text, 'Damage')[0]).toBe(
        "- Squire's Whirling Assault, everything the skill does per second: 2,628,818",
      );
      expect(sectionOf(text, HIS)).toEqual([
        "- Squire's life: 2,180",
        "- Squire's energy shield: 171",
        "- Squire's runic ward: 156",
        "- Squire's toughness: 48%",
        "- Squire's effective hit pool: 122,187",
      ]);
      expect(text).toContain(
        "Conditions assumed for the Squire by the config: a link of the player is on him (linkedToMinion); the banner is planted (bannerPlanted); the player stands in his Presence, where the 'Allies in your Presence' lines of his gear count for the player, likely, not proven in the game (playerInSquirePresence); different skills used in the past 8 seconds (squireSkillsUsed = 1)",
      );
      expect(text).toMatch(/^.*Off for the Squire.*\(squireNotDamagedRecently\)$/mu);
      expect(text).toContain(
        'The Squire is level 95 and has Strength 846 (gem 120, gems in it 100, gear 220, else 406), Dexterity 160 (gem 120, gems in it 25, gear 15), Intelligence 210 (gem 120, gems in it 75, gear 15).',
      );
      expect(text).toContain('Not counted for the Squire: charges his gear shares');
      expect(text).toContain(
        'one Whirling Assault is counted at 9 hits on a target that stays in reach',
      );
      expect(text).not.toContain('the numbers mix stages');
    },
    ENGINE_MS,
  );

  it(
    'shows his damage in his own section when the build measures another skill',
    async () => {
      const { text } = await withPob(async (pob) => pob.answered('load', { xml: otherMainXml() }));

      expect(sectionOf(text, 'Damage')[0]).toMatch(/^- Tornado, /u);
      expect(sectionOf(text, HIS)[0]).toBe(
        "- Squire's Whirling Assault, everything the skill does per second: 2,628,818",
      );
    },
    ENGINE_MS,
  );

  it(
    'says that he has no gear, and gives no damage of his',
    async () => {
      const { text } = await withPob(async (pob) => pob.answered('load', { xml: noGearXml() }));

      const reason = 'not measured: the build gives the Squire no gear of his own';
      expect(sectionOf(text, 'Damage')[0]).toBe(
        `- Squire's damage, everything the skill does per second: ${reason}`,
      );
      expect(sectionOf(text, HIS)).toEqual([`- Squire's effective hit pool: ${reason}`]);
    },
    ENGINE_MS,
  );

  it(
    'says why the sum over the marked skills is not there when he counts in it without gear',
    async () => {
      const { text } = await withPob(async (pob) =>
        pob.answered('load', { xml: noGearInSumXml() }),
      );
      expect(text).toContain(
        '- Sum over the marked skills per second: not measured: the build gives the Squire no gear of his own, counted in it: Summon Squire',
      );
    },
    ENGINE_MS,
  );

  it(
    'says nothing of him in a build that has none',
    async () => {
      const { text } = await withPob(async (pob) =>
        pob.answered('load', { xml: xmlOf('p2-made-two-sets') }),
      );
      expect(text).not.toContain('Squire');
    },
    ENGINE_MS,
  );
});

describe('show', () => {
  it(
    'lists what he wears beside what the character wears',
    async () => {
      const text = await withPob(async (pob) => {
        const id = await pob.made('load', { xml: squireXml() });
        const first = await pob.answered('show', { build_id: id, part: 'items' });
        const second = await pob.answered('show', { build_id: id, part: 'items', page: 2 });
        return first.text + second.text;
      });
      expect(text).toContain('Squire Weapon 1: Skull Post, Bolting Quarterstaff (rare)');
      expect(text).toContain('Squire Helmet: Crown of Eyes, Vermeil Circlet (unique)');
      expect(text).not.toContain('Not worn: Skull Post');
    },
    ENGINE_MS,
  );
});

describe('try', () => {
  it(
    'puts an item on him and says what it changes for him, under his name',
    async () => {
      const { text } = await withPob(async (pob) => {
        const id = await pob.made('load', { xml: otherMainXml() });
        return pob.answered('try', {
          build_id: id,
          changes: [{ kind: 'item', slot: 'squire gloves', text: PLAIN_GLOVES }],
          skip_guide: 'the test has no guide',
        });
      });
      expect(text).toMatch(
        /Squire's Whirling Assault, everything the skill does per second.*2,628,818/u,
      );
      expect(text).toMatch(/Squire's life.*2,180/u);
      expect(text).toContain('Not counted for the Squire');
      expect(text).toMatch(
        /^This change breaks nothing that Path of Building checks\. Squire's Whirling Assault, everything the skill does per second from 2,628,818 to .*; Squire's effective hit pool from 122,187 to .*; Tornado, everything the skill does per second from 251\.73 to 251\.73 \(0%\)/mu,
      );
    },
    ENGINE_MS,
  );
});

const QuerySchema = z.object({
  query: z.object({
    filters: z.object({
      type_filters: z.object({ filters: z.object({ category: z.object({ option: z.string() }) }) }),
      req_filters: z.object({ filters: z.object({ lvl: z.object({ max: z.number() }) }) }),
    }),
  }),
});

// The seam: the slot's name goes from the command through the weights of a real PoB into a search, and a found item into his set.
describe('upgrades', () => {
  it(
    'searches a slot of his for what he can wear, and ranks each found item by what it does on him',
    async () => {
      const [{ text }, query, tried] = await withPob(async (pob) => {
        openMarket('poe2', pob.market);
        const id = await pob.made('load', { xml: otherMainXml() });
        const answer = await pob.answered('upgrades', { build_id: id, slot: 'Squire Gloves' });
        const handle = /handle (L[0-9a-f]{10})/u.exec(answer.text)?.[1];
        const changes = [{ kind: 'item', slot: 'Squire Gloves', id: handle }];
        const again = await pob.answered('try', {
          ...{ build_id: id, changes, skip_guide: 'the test has no guide' },
        });
        return [answer, pob.market.market.search.asked()[0]?.query, again.text] as const;
      });

      const { filters } = QuerySchema.parse(query).query;
      expect(filters.type_filters.filters.category.option).toBe('armour.gloves');
      expect(filters.req_filters.filters.lvl.max).toBe(95);
      expect(text).toContain(
        'No `by` was given, and the slot is his: the score goes by his numbers',
      );
      const damage =
        /Squire's Whirling Assault, everything the skill does per second from 2,628,818 to ([\d,]+)/u;
      const first = text.split('\n').find((line) => line.startsWith('1. ')) ?? '';
      const ranked = damage.exec(first)?.[1];
      expect(ranked).toBeDefined();
      expect(ranked).not.toBe('2,628,818');
      expect(damage.exec(tried)?.[1]).toBe(ranked);
    },
    2 * ENGINE_MS,
  );
});

const PricedSchema = z.object({
  price: z.object({ parts: z.array(z.object({ name: z.string(), copies: z.number() })) }),
});

describe('price', () => {
  it(
    'asks for what he wears in one slot, and counts each of his pieces once in the whole build',
    async () => {
      const [slot, all] = await withPob(async (pob) => {
        pob.market.market.itemFilters.standing(() => ({ ok: true, stats: [], unmapped: [] }));
        const id = await pob.made('load', { xml: squireXml() });
        return [
          await pob.answered('price', { build_id: id, slot: 'Squire Helmet' }),
          await pob.answered('price', { build_id: id, all: true }),
        ] as const;
      });
      expect(slot.text).toContain('Squire Helmet: Crown of Eyes, Vermeil Circlet');
      const { parts } = PricedSchema.parse(all.data).price;
      const his = parts.filter(({ name }) => name.startsWith('Squire '));
      expect(his.map(({ name, copies }) => [name, copies])).toEqual([
        ['Squire Weapon 1: Skull Post, Bolting Quarterstaff', 1],
        ['Squire Body Armour: Irongrasp, Runemastered Knight Armour', 1],
        ['Squire Helmet: Crown of Eyes, Vermeil Circlet', 1],
        ['Squire Gloves: Behemoth Talons, Knightly Mitts', 1],
        ['Squire Boots: Vengeance Spur, Tasalian Greaves', 1],
      ]);
    },
    ENGINE_MS,
  );
});

describe('compare', () => {
  it(
    'ranks his pieces by his numbers and calls his set no stage',
    async () => {
      const { text } = await withPob(async (pob) => {
        const id = await pob.made('load', { xml: otherMainXml() });
        const changes = [
          { kind: 'item', slot: 'Squire Weapon 1', text: normalItem('Slim Mace') },
          { kind: 'item', slot: 'Squire Gloves', text: PLAIN_GLOVES },
        ];
        const other = await pob.made('change', { build_id: id, changes });
        return pob.answered('compare', { build_id: id, other_build_id: other });
      });
      expect(text).toMatch(/^- -\d+%: Squire Weapon 1: Slim Mace.*2,628,818 to /mu);
      expect(text).toMatch(
        /^Each line: the score, the piece, then Squire's Whirling Assault.*; Squire's effective hit pool; Tornado/mu,
      );
      expect(text).not.toContain('not in use');
    },
    ENGINE_MS,
  );

  it(
    'names his set as his where one build has none',
    async () => {
      const { text } = await withPob(async (pob) => {
        const id = await pob.made('load', { xml: noGearXml() });
        const other = await pob.made('load', { xml: squireXml() });
        return pob.answered('compare', { build_id: id, other_build_id: other, pieces: 'no' });
      });
      expect(text).toContain("The Squire's own item set: only theirs has one, sq");
      expect(text).not.toContain('Stages only theirs has');
    },
    ENGINE_MS,
  );
});

describe('why', () => {
  it.each([
    ['his damage while another skill is the main one', otherMainXml, 'Squire.CombinedDPS'],
    ['the damage while he is the main skill', squireXml, 'damage'],
  ] as const)(
    'measures %s without each thing he wears',
    async (_, xml, output) => {
      const { text } = await withPob(async (pob) => {
        const id = await pob.made('load', { xml: xml() });
        return pob.answered('why', { build_id: id, output, measure_top: 5, wait_s: 45 });
      });
      for (const item of ['Skull Post', 'Irongrasp', 'Crown of Eyes', 'Behemoth Talons']) {
        expect(text).toMatch(new RegExp(`${item}.*2,628,818`, 'u'));
      }
    },
    ENGINE_MS,
  );
});
