// @layer e2e. A listing as PoB's own reader writes it, on a real PoB, with no request started.
import { join } from 'node:path';
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { EngineRequest, ReadListing } from '../src/engine/protocol.ts';
import { measuredOf, withEngine, xmlOf, type Ask, type AskRaw } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const STAND_INS = join(import.meta.dirname, 'market-stand-ins.lua');
const LISTINGS = 'packages/game-data/test/fixtures';

const ItemSchema = z.looseObject({ explicitMods: z.array(z.unknown()) });
const ListingSchema = z.object({ item: ItemSchema });
type Item = z.infer<typeof ItemSchema>;

const recorded = <T>(path: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFixture(`${LISTINGS}/${path}`), schema, 'a recorded listing');
  if (!parsed.ok) {
    throw new Error(`${path} has another shape`);
  }
  return parsed.value;
};
const itemOf = (path: string): Item => recorded(path, ListingSchema).item;
const ringNamed = (name: string): Item => {
  const listings = recorded('poe2/listings-ring-resistances.json', z.array(ListingSchema));
  const found = listings.find(({ item }) => item['name'] === name);
  if (found === undefined) {
    throw new Error(`no recorded ring ${name}`);
  }
  return found.item;
};

const SkillSchema = z.looseObject({ values: z.array(z.tuple([z.string(), z.number()])) });
const GrantingSchema = z.object({ item: z.looseObject({ grantedSkills: z.array(SkillSchema) }) });
/** The recorded items that grant a skill: a spear, a sceptre, staves, shields and a wand. */
const granting = (): readonly z.infer<typeof GrantingSchema>['item'][] =>
  readFixture(`${LISTINGS}/poe2/listings/items-1-0.ndjson`)
    .split('\n')
    .filter((line) => line.includes('"grantedSkills"'))
    .map((line) => {
      const parsed = parseJson(line, GrantingSchema, 'a recorded item');
      if (!parsed.ok) {
        throw new Error('a recorded item has another shape');
      }
      return parsed.value.item;
    });

type From = Extract<EngineRequest, { readonly op: 'read-listing' }>['from'];
type Asked = { readonly xml: string; readonly slot: string; readonly from: From };
type Read = Exclude<ReadListing, { readonly refused: unknown }>;

const answerOf = async (ask: Ask, asked: Asked): Promise<ReadListing> => {
  const answer = await ask({ op: 'read-listing', ...asked });
  if (!answer.ok) {
    throw new Error(`${answer.code}: ${answer.message}`);
  }
  return answer.value;
};
const readOf = async (ask: Ask, asked: Asked): Promise<Read> => {
  const value = await answerOf(ask, asked);
  if ('refused' in value) {
    throw new Error(`${value.refused.code}: ${value.refused.message}`);
  }
  return value;
};
const json = (item: Item): From => ({ json: JSON.stringify(item) });

const startedRequests = async (askRaw: AskRaw, xml: string): Promise<string> => {
  const answer = await askRaw({ op: 'list', xml, ask: { list: 'requests-started' } });
  return z.object({ value: z.object({ note: z.string() }) }).parse(answer).value.note;
};

describe('a recorded listing', () => {
  it(
    "becomes the text PoB's reader makes and no request is started",
    async () => {
      await withEngine(
        'pob2',
        async (ask, askRaw) => {
          const xml = xmlOf('p2-made-two-sets');

          const read = await readOf(ask, {
            ...{ xml, slot: 'Ring 1', from: json(ringNamed('Plague Nail')) },
          });

          expect(read.text.split('\n')).toEqual([
            ...['Rarity: Rare', 'Plague Nail', 'Gold Ring', 'Item Level: 79', 'LevelReq: 52'],
            ...['Implicits: 1', '7% increased Rarity of Items found'],
            ...['Adds 10 to 14 Physical Damage to Attacks', '+194 to Accuracy Rating'],
            ...['+111 to maximum Life', '+33% to Cold Resistance'],
            '{crafted}17% increased Rarity of Items found',
            '{desecrated}+15% to Fire and Chaos Resistances',
          ]);
          expect(read).toMatchObject({ fits: true, notRead: [], anoints: [] });
          expect(read.item).toMatchObject({
            ...{ name: 'Plague Nail', base: 'Gold Ring', rarity: 'RARE', itemLevel: 79 },
            ...{ slot: null, use: 'not-worn' },
          });
          expect(read.item.lines.map(({ marks }) => marks).slice(-2)).toEqual([
            ['crafted'],
            ['desecrated'],
          ]);
          expect(await startedRequests(askRaw, xml)).toBe('0');

          // The control: the same queue, processed, is counted. The answer itself has no schema.
          await askRaw({ op: 'options' });
          await expect(askRaw({ op: 'start-a-request', xml })).resolves.toBeDefined();
          expect(await startedRequests(askRaw, xml)).toBe('1');
        },
        [STAND_INS],
      );
    },
    ENGINE_MS,
  );

  it(
    'PoE2: sockets, runes, marks, a corrupted one, what the reader leaves out is named, what it cannot read is refused',
    async () => {
      await withEngine('pob2', async (ask) => {
        const xml = xmlOf('p2-made-two-sets');
        const staff = itemOf('poe2/listings/golem-post-bladed-quarterstaff.fetch.json');
        // No recorded PoE2 listing holds a rune, a fractured line or a corruption: these fields are added to one.
        const made: Item = {
          ...staff,
          ...{
            sockets: [
              { group: 0, type: 'rune' },
              { group: 1, type: 'rune' },
            ],
            corrupted: true,
          },
          runeMods: [{ description: '20% increased [Physical] Damage' }],
          explicitMods: [
            { description: '+12 to [Strength]', flags: { fractured: true } },
            ...staff.explicitMods,
          ],
          bondedMods: [{ description: 'Bonded: +40 to maximum Life' }],
          somethingNew: { of: 'the next league' },
        };

        const read = await readOf(ask, { xml, slot: 'Weapon 1', from: json(made) });

        const lines = read.text.split('\n');
        expect(lines).toContain('Sockets: S S');
        expect(lines).toContain('{enchant}{rune}20% increased Physical Damage');
        expect(lines).toContain('{fractured}+12 to Strength');
        expect(lines.at(-1)).toBe('Corrupted');
        expect(read.item).toMatchObject({ states: ['corrupted'], type: 'Quarterstaff' });
        expect(read.item.sockets).toHaveLength(2);
        expect(read.notRead).toContain('Bonded: +40 to maximum Life');

        const wand = await readOf(ask, {
          ...{ xml, slot: 'Ring 1' },
          from: json(itemOf('poe2/listings/cursecarver-acrid-wand.fetch.json')),
        });
        expect(wand.fits).toBe(false);
        expect(wand.notRead).toEqual([]);
        expect(wand.text).toContain('\nImplicits: 1\nGrants Skill: Level 14 Decompose\n');

        const ring = ringNamed('Gloom Loop');
        // No sockets: the reader writes an empty line of them, and a try of that text would report it.
        const bare = await readOf(ask, {
          xml,
          slot: 'Ring 1',
          from: json({ ...ring, sockets: [] }),
        });
        expect(bare.text).not.toContain('Sockets');
        const { facts } = measuredOf(
          await ask({
            ...{ op: 'measure', xml },
            changes: [{ kind: 'item', slot: 'Ring 1', text: bare.text, carry: [] }],
          }),
        );
        const tried = facts.items.find(({ slot }) => slot === 'Ring 1');
        expect(tried?.name).toBe('Gloom Loop');
        expect(tried?.lines.filter(({ understood }) => !understood)).toEqual([]);

        const codeOf = async (slot: string, from: From): Promise<string> => {
          const value = await answerOf(ask, { xml, slot, from });
          return 'refused' in value ? value.refused.code : 'taken';
        };

        expect(await codeOf('Nose', json(ring))).toBe('unknown-slot');
        expect(await codeOf('Ring 1', { json: '{"name":' })).toBe('bad-arguments');
        // The trade site's older form: lines as plain texts, which this pin's reader does not know.
        expect(await codeOf('Ring 1', json({ ...ring, explicitMods: ['+1 to Level'] }))).toBe(
          'unknown-item',
        );
        expect(await codeOf('Ring 1', json({ ...ring, typeLine: 'Ring of no Base' }))).toBe(
          'unknown-item',
        );
        expect(await codeOf('Ring 1', json(ring))).toBe('taken');
      });
    },
    ENGINE_MS,
  );

  it(
    'PoE2: carries each skill its base grants, first among the implicits',
    async () => {
      await withEngine('pob2', async (ask) => {
        const xml = xmlOf('p2-made-two-sets');
        for (const item of granting()) {
          const read = await readOf(ask, {
            xml,
            slot: 'Weapon 1',
            from: { json: JSON.stringify(item) },
          });

          const lines = item.grantedSkills.map(
            ({ values }) => `Grants Skill: ${values[0]?.[0] ?? 'none'}`,
          );
          const all = read.text.split('\n');
          const header = all.findIndex((line) => line.startsWith('Implicits: '));
          expect(all.slice(header + 1, header + 1 + lines.length)).toEqual(lines);
          expect(read.notRead.filter((line) => line.startsWith('Grants Skill'))).toEqual([]);
          const implicits = read.item.lines.filter(({ section }) => section === 'implicit');
          expect(implicits.map(({ text }) => text)).toEqual(expect.arrayContaining(lines));
        }
      });
    },
    ENGINE_MS,
  );

  it(
    'PoE1: a corrupted and a fractured one, an item text, an anoint with its recipe',
    async () => {
      await withEngine('pob1', async (ask) => {
        const xml = xmlOf('p1-vortex');
        const read = async (file: string): Promise<Read> =>
          await readOf(ask, {
            ...{ xml, slot: 'Jewel 36634', from: json(itemOf(`poe1/listings/${file}.fetch.json`)) },
          });

        const quiver = await read('corrupted-rare');
        expect(quiver.text.split('\n').at(-1)).toBe('Corrupted');
        expect(quiver).toMatchObject({ fits: false, item: { states: ['corrupted'] } });
        const jewel = await read('fractured');
        expect(jewel.text).toContain('\n{fractured}Adds 11 to 23 Fire Damage to Attacks\n');
        expect(jewel).toMatchObject({ fits: true, notRead: [] });
        // The reader's own line for the kind of the jewel, which PoB then does not read.
        expect(jewel.text.split('\n')).not.toContain('Abyss');

        const text =
          'Rarity: RARE\nCorpus Charm\nOnyx Amulet\nImplicits: 1\n{enchant}Allocates Cruel Preparation\nNo such line';
        const amulet = await readOf(ask, { xml, slot: 'Amulet', from: { text } });
        expect(amulet).toMatchObject({ text, notRead: ['No such line'] });
        expect(amulet.anoints.map(({ notable }) => notable)).toEqual(['Cruel Preparation']);
        expect(amulet.anoints[0]?.recipe).toHaveLength(3);
      });
    },
    ENGINE_MS,
  );
});
