// @layer e2e. A ranking on the real PoB gives one table in any order and on any number of engines, over a base that is the corpus's.
import { loadScaledMs } from '@exile-workbench/config/testing';
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RowSchema } from '../src/measure/row.ts';
import { expectedOutputs, outputDifferences, fileOf } from './corpus.testkit.ts';
import { rawOf, storedIn, withFolder, withPob, withPobIn, type Opened } from './pob.testkit.ts';

const RANK_MS = loadScaledMs(120_000);
const BASE_MS = loadScaledMs(60_000);

type Candidate = { readonly name: string; readonly changes: readonly unknown[] };

const one = (name: string, change: unknown): Candidate => ({ name, changes: [change] });
const ring = (base: string, line: string): string =>
  `Rarity: RARE\nTrial Loop\n${base}\nImplicits: 0\n${line}`;

const LINES = [
  ...['+60 to maximum Life', '+40% to Cold Resistance', '+40% to Fire Resistance'],
  ...['+40% to Lightning Resistance', '+20% to Chaos Resistance', '+60 to maximum Mana'],
  ...['+30 to Strength', '+30 to Dexterity', '+30 to Intelligence', '20% increased Damage'],
  ...['10% increased Cast Speed'],
  // PoB reads none of the next line, and two rows with one change stand by their names.
  ...['Projectiles Return to you'],
] as const;

const boss = (value: string): unknown => ({ kind: 'config', option: 'enemyIsBoss', value });

/** At least 23 of them: the third engine starts when more than 20 wait behind the first two. */
const candidatesOf = (base: string, own: readonly Candidate[]): readonly Candidate[] => [
  ...LINES.map((line) => one(line, { kind: 'item', slot: 'Ring 1', text: ring(base, line) })),
  ...['one', 'two'].map((name) =>
    one(`equal ${name}`, { kind: 'item', slot: 'Ring 2', text: ring(base, '+10 to Strength') }),
  ),
  one('no left ring', { kind: 'empty', slot: 'Ring 1' }),
  one('no amulet', { kind: 'empty', slot: 'Amulet' }),
  one('boss None', boss('None')),
  one('boss Uber', boss('Uber')),
  one('no such slot', { kind: 'empty', slot: 'Ring 9' }),
  ...own,
];

const LISTS = {
  poe2: {
    corpus: 'p2-made-two-sets',
    candidates: candidatesOf('Iron Ring', [
      one('rune', { kind: 'rune', slot: 'Body Armour', socket: 2, rune: 'Greater Glacial Rune' }),
      one('The Power Within', { kind: 'passive', add: 27_176, attribute: 'dex' }),
      one('without Blur', { kind: 'passive', remove: 35_987 }),
      one('Elemental Armament I', { kind: 'gem', skill: '#1.1', add: 'Elemental Armament I' }),
      one('Whirling Slash', { kind: 'main-skill', skill: 'Whirling Slash' }),
    ]),
  },
  poe1: {
    corpus: 'p1-vortex',
    candidates: candidatesOf('Coral Ring', [
      one('anoint Sentinel', { kind: 'anoint', notable: 19_144 }),
      one('Prodigal Perfection', { kind: 'passive', add: 10_115 }),
      one('without Fangs', { kind: 'passive', remove: 46_408 }),
      one('no Hypothermia', { kind: 'gem', skill: '#5.1', remove: 'Hypothermia' }),
      one('Storm Brand', { kind: 'main-skill', skill: 'Storm Brand' }),
    ]),
  },
} as const satisfies Readonly<
  Record<Game, { readonly corpus: string; readonly candidates: readonly Candidate[] }>
>;

// The same at every run: 7 shares no factor with the length of the lists.
const shuffled = (all: readonly Candidate[]): readonly Candidate[] =>
  all.flatMap((_, at) => all[(at * 7 + 3) % all.length] ?? []);

const ORDERS = {
  forward: (all: readonly Candidate[]) => all,
  reversed: (all: readonly Candidate[]) => all.toReversed(),
  shuffled,
} as const;
type Order = keyof typeof ORDERS;

type Table = { readonly order: Order; readonly text: string };
const RankedSchema = z.object({
  rows: z.array(z.object({ rank: z.number().nullable(), row: RowSchema })),
});

/** The text of `rank` for the list in each order, with the place of every row, and the engines alive at its end. */
const tablesOn = async (
  game: Game,
  maxEngines: number,
  orders: readonly Order[],
): Promise<{ readonly engines: number; readonly tables: readonly Table[] }> =>
  await withPob(
    async (pob) => {
      const { corpus, candidates } = LISTS[game];
      const id = await pob.made('load', { xml: fileOf(corpus) });
      const tables: Table[] = [];
      for (const order of orders) {
        const list = ORDERS[order](candidates);
        const asked = { build_id: id, candidates: list, rows: list.length };
        const { text, data } = await pob.answered('rank', asked);
        const { rows } = RankedSchema.parse(data);
        // A row an engine failed on would stand in the table of every order with the same words.
        expect(rows.filter(({ row }) => row.status === 'not-measured')).toEqual([]);
        // A long text is its first page: the places of the others stand here. Each run has an id of its own.
        const places = rows.map(({ rank, row }) => `${String(rank)} ${row.name}`);
        const shown = text.replaceAll(/`run_id` \w+/gu, '`run_id`');
        tables.push({ order, text: [shown, ...places].join('\n') });
      }
      return { engines: pob.state().alive[game], tables };
    },
    { maxEngines },
  );

describe('one list forward, reversed and shuffled', () => {
  // PoE2 runs them all. PoE1 proves its own tables on fewer, as the file has two minutes.
  it.each([
    ['poe2', ['forward', 'reversed', 'shuffled'], ['forward', 'reversed', 'shuffled']],
    ['poe1', ['forward'], ['shuffled']],
  ] as const)(
    'gives byte-equal tables on 1 and on 3 engines, %s',
    async (game, onOne, onThree) => {
      const alone = await tablesOn(game, 1, onOne);
      const together = await tablesOn(game, 3, onThree);
      const [first] = alone.tables;

      expect([alone.engines, together.engines]).toEqual([1, 3]);
      expect(first?.text).toContain(`Offered ${String(LISTS[game].candidates.length)}: measured`);
      for (const { order, text } of [...alone.tables, ...together.tables]) {
        expect(text, order).toBe(first?.text);
      }
    },
    RANK_MS,
  );
});

const STATS = ['CombinedDPS', 'TotalEHP', 'Life', 'Mana', 'EnergyShield', 'FireResist'] as const;
const StoredSchema = z.object({
  measured: z.object({
    outputs: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  }),
});

/** The base a ranking prints, and the one it was held to, against the corpus file. */
const baseDifferences = async (
  pob: Opened,
  dir: string,
  corpus: string,
): Promise<readonly string[]> => {
  const id = await pob.made('load', { xml: fileOf(corpus) });
  const { text, data } = await pob.answered('rank', {
    build_id: id,
    candidates: [one('boss None', boss('None'))],
    by: STATS.map((stat) => ({ stat, weight: 1 })),
  });
  const want = expectedOutputs(corpus);
  const only = new Map([...want].filter(([name]) => STATS.some((stat) => stat === name)));
  const printed = RankedSchema.parse(data).rows.flatMap(({ row }) => {
    const from = new Map(row.columns.flatMap((column) => rawOf(column.stat, column.from)));
    return outputDifferences(only, from).map((line) => `${corpus}, ${row.name}: ${line}`);
  });
  const { outputs } = storedIn(dir, id, StoredSchema).measured;
  // JSON has no word for a number that is none: those stand beside the outputs.
  const finite = new Map([...want].filter(([, v]) => typeof v !== 'number' || Number.isFinite(v)));
  const recorded = outputDifferences(finite, new Map(Object.entries(outputs)));
  return [
    ...printed,
    ...recorded.map((line) => `${corpus}, the record: ${line}`),
    ...(text.includes('WARNING: the record') ? [`${corpus}: the record was wrong`] : []),
  ];
};

describe('the base of a run', () => {
  it(
    'equals the corpus file',
    async () => {
      await withFolder(async (dir) => {
        await withPobIn(dir, async (pob) => {
          for (const corpus of ['p2-flameblast', 'p1-spectre']) {
            expect(await baseDifferences(pob, dir, corpus)).toEqual([]);
          }
        });
      });
    },
    BASE_MS,
  );
});
