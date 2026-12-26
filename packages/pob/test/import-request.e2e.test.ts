// @layer e2e. S43 R6, AC73: the engine's `import` on a real PoB, with PoB's own PoE1 sample and a PoE2 character in the shapes of PoB's import tests.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Imported } from '../src/engine/protocol.ts';
import type { Gap } from '../src/import/gaps.ts';
import {
  measuredOf,
  outputDifferences,
  sharedEngine,
  withEngine,
  type Ask,
  type Vendor,
} from './corpus.testkit.ts';
import {
  corpusPassives,
  gapsIn,
  HASH,
  importOf,
  item,
  kinds,
  poe1Sample,
  poe2Character,
} from './import.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const onEngine = sharedEngine();
/** The answer without the count of writes, which is the engine's own over its life. */
const stateOf = (made: Imported): Imported => ({ ...made, writesRefused: 0 });

/** What differs when the stored text is loaded again. */
const reloaded = async (ask: Ask, { xml, outputs }: Imported): Promise<readonly string[]> =>
  outputDifferences(outputs, measuredOf(await ask({ op: 'measure', xml, changes: [] })).outputs);

/** In a process that has seen no other character. */
const alone = async (vendor: Vendor, character: object): Promise<Imported> =>
  await withEngine(vendor, async (ask) => importOf(ask, character));

describe('an imported character', () => {
  it(
    'PoE2: every item in a place PoB knows is placed, unknown gems are named, weapon sets and picks stay',
    async () => {
      const { corpus, made, differs } = await onEngine('pob2', async (ask) => {
        const passives = await corpusPassives(ask);
        const answer = await importOf(ask, poe2Character(passives));
        return { corpus: passives, made: answer, differs: await reloaded(ask, answer) };
      });

      expect(made.placed).toEqual([
        { id: 'bow', slot: 'Weapon 1' },
        { id: 'sceptre', slot: 'Weapon 1 Swap' },
        { id: 'quiver', slot: 'Weapon 2' },
        { id: 'charm', slot: 'Charm 1' },
        { id: 'jewel', slot: 'Jewel 26725' },
      ]);
      // The socket of the jewel is not allocated: it stands there and counts for nothing.
      expect(made.facts.items.at(-1)).toMatchObject({ slot: 'Jewel 26725', use: 'no-slot' });
      expect(made.unknownGems).toEqual(['No Such Support', 'No Such Skill']);
      const gemsOf = made.facts.skillGroups.map(({ gems }) => gems.map(({ name }) => name));
      expect(gemsOf).toContainEqual(['Fireball', 'Unleash']);
      expect(made.facts.skillGroups[0]?.gems[0]).toMatchObject({ level: 12, quality: 7 });
      expect(made.facts.passives.allocated).toEqual(corpus.allocated);
      expect(differs).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    'PoE1: the gear of a guardian is placed too, an unknown gem is named, and the name stands nowhere',
    async () => {
      const { name, character } = poe1Sample();
      const worn = character.equipment.find(({ inventoryId }) => inventoryId === 'Helm');
      const helm = { ...worn, id: 'guardian-helm', socketedItems: [] };
      const [sample] = character.equipment.flatMap(({ socketedItems = [] }) => socketedItems);
      const unknown = { ...sample, socket: 0, typeLine: 'No Such Gem' };
      const equipment = character.equipment.map((held) =>
        held.inventoryId === 'Boots' ? { ...held, socketedItems: [unknown] } : held,
      );

      const { made, differs } = await onEngine('pob1', async (ask) => {
        const answer = await importOf(ask, { ...character, equipment, guardian: [helm] });
        return { made: answer, differs: await reloaded(ask, answer) };
      });

      const ids = [...equipment, helm, ...character.jewels].map(({ id }) => id);
      expect(made.placed).toHaveLength(ids.length);
      expect(new Set(made.placed.map(({ id }) => id))).toEqual(new Set(ids));
      expect(made.unknownGems).toEqual(['No Such Gem']);
      expect(made.xml).toContain(`lastCharacterHash="${HASH}"`);
      expect(made.xml).not.toContain(name);
      expect(differs).toEqual([]);
    },
    ENGINE_MS,
  );
});

describe('two characters on one engine', () => {
  it(
    'the second answers as a new engine does, with the level, the class and the passives of its JSON',
    async () => {
      const { character: whole } = poe1Sample();
      const worn = whole.equipment.find(({ inventoryId }) => inventoryId === 'Helm');
      // The first holds what the second has not: gear and a set of its guardian.
      const guardian = [{ ...worn, id: 'guardian-helm', socketedItems: [] }];
      const character = { ...whole, equipment: whole.equipment.slice(0, 2) };

      const second = await onEngine('pob1', async (ask) => {
        await importOf(ask, { ...whole, class: 'Witch', level: 60, guardian });
        return importOf(ask, character);
      });

      expect(stateOf(second)).toEqual(stateOf(await alone('pob1', character)));
      expect(second.facts.identity).toMatchObject({
        ...{ level: 99, className: 'Templar', ascendancy: 'Hierophant' },
      });
      const held = new Set(second.facts.passives.allocated.map(({ id }) => id));
      expect(character.passives.hashes.filter((id) => !held.has(id))).toEqual([]);
      expect(second.facts.passives.asked).toHaveLength(character.passives.hashes.length);
    },
    2 * ENGINE_MS,
  );

  it(
    'the same in PoE2, where the first one had gems PoB does not know',
    async () => {
      const { first, second, bare } = await onEngine('pob2', async (ask) => {
        const made = poe2Character(await corpusPassives(ask));
        const character = { ...made, level: 40, equipment: [], skills: [], jewels: [] };
        return {
          bare: character,
          first: await importOf(ask, made),
          second: await importOf(ask, character),
        };
      });

      expect(first.unknownGems).not.toEqual([]);
      expect(stateOf(second)).toEqual(stateOf(await alone('pob2', bare)));
      const { identity } = second.facts;
      expect(identity).toMatchObject({ level: 40, className: 'Ranger', ascendancy: 'Deadeye' });
      const { asked, questRewards } = second.facts.passives;
      expect(questRewards).toEqual({ taken: 9, of: 19 });
      // A quest reward costs no point.
      expect(identity.passives + identity.ascendancyPassives + 9).toBe(asked.length);
      expect([second.placed, second.unknownGems, second.facts.items]).toEqual([[], [], []]);
    },
    2 * ENGINE_MS,
  );
});

describe('what an import lacks', () => {
  it(
    'PoE2: every rune PoB knows keeps its name, and one it does not know keeps it too',
    async () => {
      const armour = [
        ['Rusted Cuirass', 'BodyArmour'],
        ['Rusted Greathelm', 'Helm'],
        ['Stocky Mitts', 'Gloves'],
        ['Rough Greaves', 'Boots'],
      ] as const;
      const lost = await onEngine('pob2', async (ask) => {
        const names = await ask({ op: 'names', treeVersion: '1_0' });
        const runes = names.ok ? names.value.runes.map(({ name }) => name) : [];
        const asked = [...runes, 'Unheard Rune'];
        const found: string[] = [];
        for (let at = 0; at < asked.length; at += 3 * armour.length) {
          const equipment = armour.map(([base, inventoryId], nth) => {
            const held = asked.slice(at + 3 * nth, at + 3 * nth + 3);
            return {
              ...item(inventoryId, base, { inventoryId }),
              ...{ frameType: 2, rarity: 'Rare', name: 'Some Name' },
              sockets: held.map((_, group) => ({ group, type: 'rune' })),
              socketedItems: held.map((rune, socket) => ({
                ...{ ...item(`${inventoryId}-${String(socket)}`, rune, { inventoryId }), socket },
              })),
            };
          });
          const bare = { hashes: [], specialisations: {}, skill_overrides: {}, quest_stats: [] };
          const character = { class: 'Deadeye', level: 80, league: 'Standard', equipment };
          const { made, gaps } = await gapsIn(ask, 'poe2', {
            ...{ ...character, skills: [], jewels: [], passives: bare },
          });
          expect(made.placed).toHaveLength(armour.length);
          found.push(...kinds(gaps, 'rune'));
        }
        expect(runes.length).toBeGreaterThan(300);
        return found;
      });

      expect(lost).toEqual([]);
    },
    ENGINE_MS,
  );

  it(
    'PoE1: passives match by id, those of cluster jewels by the names of the JSON, dropped gems are named',
    async () => {
      const { character } = poe1Sample();
      const { passives } = character;
      const [head, ...gear] = character.equipment.map((held) => structuredClone(held));
      const gems = [head, ...gear].flatMap((held) => held?.socketedItems ?? []);
      const plain = gems.find((each) => each['hybrid'] === undefined && !('abyssJewel' in each));
      const half = gems.find((each) => each['hybrid'] !== undefined);
      if (plain === undefined || half === undefined) {
        throw new Error('the sample has no such gem');
      }
      const wholeName = half.typeLine;
      plain.typeLine = 'Unheard Gem';
      half['hybrid'] = { baseTypeName: 'Unheard Half' };

      const { whole, broken } = await onEngine('pob1', async (ask) => ({
        whole: await gapsIn(ask, 'poe1', character),
        broken: await gapsIn(ask, 'poe1', {
          ...{ ...character, equipment: [head, ...gear] },
          passives: { ...passives, hashes: [...passives.hashes, 64_999] },
        }),
      }));

      expect(whole.made.unknownGems).toEqual([]);
      expect(broken.made.unknownGems).toHaveLength(2);
      expect(new Set(broken.made.unknownGems)).toEqual(new Set([wholeName, 'Unheard Gem']));
      const ids = (gaps: readonly Gap[]) =>
        kinds(gaps, 'passive').filter((what) => what.includes('by id'));
      expect(ids(whole.gaps)).toEqual([]);
      expect(ids(broken.gaps)).toEqual(['1 passives, by id: 64999']);

      // GGG's number 5 is PoB's 16: only a name is the same in both.
      expect(kinds(whole.gaps, 'passive')).toEqual([
        '3 passives of cluster jewels: Small Jewel Socket, Dragon Hunter, Fire Resistance',
      ]);
    },
    ENGINE_MS,
  );
});

// Last: an engine that refused is not lent again.
describe('a character PoB cannot read', () => {
  it(
    'a text that is no JSON is refused',
    async () => {
      const answer = await onEngine('pob1', async (ask) =>
        ask({ op: 'import', character: '{"level": 1', nameHash: HASH }),
      );

      expect(answer).toMatchObject({ ok: false, code: 'refused-by-pob' });
    },
    ENGINE_MS,
  );
});
