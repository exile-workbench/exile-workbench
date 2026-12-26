// @layer e2e. S42 R34, R35, AC21: the items of the corpus builds, as the real PoB reads them, written as item copies
// through the port and the real filters door. Nothing is sent: the doors asked here read the item tables alone.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { LeagueIdSchema, type Game } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { calledBy, isUnique, kindOf, readLines } from '@exile-workbench/pob';
import type { EquippedItem, ItemLine } from '@exile-workbench/pob/protocol';
import { buildQuery } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { corpusBuilds } from '../../../../../tools/pob-corpus/src/builds.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { MODULES } from '../../modules.ts';
import { loadGamesData } from '../../start/game-data.ts';
import { marketPortOf } from './market-port.ts';
import { inRepo, realEngines, xmlOf, type Engines } from './real-engines.testkit.ts';

const E2E_MS = loadScaledMs(120_000);
const GAMES = ['poe1', 'poe2'] as const;
const NO_REFUSAL = ['not-searched', 'read-limit'] as const;
const VENDOR = { poe1: 'pob1', poe2: 'pob2' } as const satisfies Record<Game, string>;

const factsOf = async (
  engines: Engines,
  {
    game,
    file,
    signal,
  }: { readonly game: Game; readonly file: string; readonly signal: AbortSignal },
) => {
  const xml = await xmlOf(file);
  const reply = await engines.ask(game, { op: 'measure', xml, changes: [] }, { signal });
  if (!reply.ok || !('facts' in reply.value)) {
    throw new Error(reply.ok ? 'another answer than a measurement' : reply.message);
  }
  return reply.value.facts;
};

/** Every item of the game's corpus builds once, worn or not. */
const corpusItems = async (engines: Engines, game: Game): Promise<readonly EquippedItem[]> => {
  const { signal } = new AbortController();
  const items = new Map<string, EquippedItem>();
  for (const { file } of corpusBuilds().filter(
    (build) => build.vendor === VENDOR[game] && build.whatIfOf === undefined,
  )) {
    const facts = await factsOf(engines, { game, file, signal });
    const spare = facts.spareItems.map((item) => ({ ...item, slot: '', use: 'on' as const }));
    for (const item of [...facts.items, ...spare]) {
      items.set(item.id, item);
    }
  }
  return [...items.values()];
};

/** The port over the registry's own agent module, so the filters door is the one a command asks. */
const portOver = async (games: Readonly<Record<Game, GameData>>) => {
  const agent = MODULES.find(({ name }) => name === 'agent');
  if (agent === undefined) {
    throw new Error('no agent module in the registry');
  }
  const gameDataOf = (game: Game) => ({ ok: true, value: games[game] }) as const;
  const ctx = testModuleContext('agent', { gameDataOf });
  const { provides } = await agent.start(ctx, {});
  return marketPortOf({ ...ctx, peers: { ...ctx.peers, ...provides } });
};

/** Both corpora at once, each on an engine of its own. */
const readCorpus = async () => {
  const [poe1, poe2] = await Promise.all(
    GAMES.map(async (game) => {
      const engines = realEngines();
      return corpusItems(engines, game).finally(async () => engines.stop());
    }),
  );
  return { poe1: poe1 ?? [], poe2: poe2 ?? [] };
};

const openWorld = async () => {
  const items = readCorpus();
  const { gameDataOf } = await loadGamesData(
    {
      dir: inRepo('packages/game-data/'),
      bundleUrl: await ensureEe2CoreBundle(),
      aptBundleUrl: await ensureAptCoreBundle(),
    },
    { debug: () => undefined, info: () => undefined, error: () => undefined },
  );
  const dataOf = (game: Game): GameData => {
    const loaded = gameDataOf(game);
    if (!loaded.ok) {
      throw new Error(loaded.error);
    }
    return loaded.value;
  };
  const data = { poe1: dataOf('poe1'), poe2: dataOf('poe2') };
  return { items: await items, data, port: await portOver(data) };
};
type World = Awaited<ReturnType<typeof openWorld>>;

/** The item's copy as `pob price` makes it, with the lines it reads; the door's text when it does not know the item. */
const copyOf = async ({ port }: World, game: Game, item: EquippedItem) => {
  const { signal } = new AbortController();
  const names = await port.names({ game }, signal);
  if (!names.ok) {
    throw new Error(names.text);
  }
  const called = calledBy(game, names.names);
  const base = called(item.base, ['item']);
  const name = called(item.name, ['unique']);
  const caller = { purpose: 'pob price', build: 'b1', game } as const;
  const read = await readLines({ item, name, base }, { port, caller }, signal);
  if (!read.ok) {
    // `pob price` names this cause only, so the door must read every item whose name a table holds.
    if (name.known || !isUnique(item)) {
      throw new Error(`${item.name}: ${read.text}`);
    }
    return read.text;
  }
  const write = async (leaveOut: readonly string[]): Promise<string> => {
    const ask = { game, item, name: name.name, base: base.name, leaveOut };
    const copy = await port.itemCopy(ask, signal);
    if (!copy.ok) {
      throw new Error(copy.text);
    }
    return copy.text;
  };
  const leaveOut = read.unmapped.map(({ line }) => line);
  return { read, leaveOut, write, text: await write(leaveOut) };
};

/** What the price check makes of a copy: its numbers by trade id, and the filters it sends. Or why it refuses the copy. */
const searchedBy = ({ data }: World, game: Game, itemText: string) => {
  const built = data[game].buildInput({
    itemText,
    unidUnique: null,
    league: LeagueIdSchema.parse('Standard'),
    trade: { collapse: 'api', currency: null, listed: null },
  });
  if (!built.ok || built.value.kind !== 'input') {
    return { refused: built.ok ? built.value.kind : built.error.reason };
  }
  const { input } = built.value;
  // The game's own body builder, as a price run takes it.
  const shown = input.stats.filter(({ hidden, disabled }) => !hidden && !disabled);
  const body = (data[game].poe1?.request ?? buildQuery)(input, shown);
  return body.ok
    ? {
        numbers: Object.fromEntries(
          input.stats.map(({ tradeIds, roll }) => [tradeIds[0] ?? '', roll?.min]),
        ),
        sent: JSON.stringify(body.value.body.query.stats),
      }
    : { refused: body.error.kind };
};

type Copied = Exclude<Awaited<ReturnType<typeof copyOf>>, string>;

/** The lines left out that the price check would have read, put back one by one. */
const readable = async (world: World, game: Game, { read, leaveOut, write }: Copied) => {
  const wrong: string[] = [];
  // A line of a list the site does not know has no place in a copy to put it back to.
  const refused = read.unmapped.filter(({ reason }) => !NO_REFUSAL.some((r) => r === reason));
  for (const { line } of refused) {
    const back = searchedBy(world, game, await write(leaveOut.filter((text) => text !== line)));
    wrong.push(...('refused' in back ? [] : [`left out, yet read: ${line}`]));
  }
  return { lines: refused.length, wrong };
};

/** The lines named as not searched that a search counts, taken out one by one. */
const counted = async (world: World, game: Game, { read, leaveOut, write, text }: Copied) => {
  const wrong: string[] = [];
  const { sent: whole } = searchedBy(world, game, text);
  for (const { line } of read.unsent) {
    const less = searchedBy(world, game, await write([...leaveOut, line]));
    const same = 'refused' in less || less.sent === whole;
    wrong.push(...(same ? [] : [`not searched, yet counted: ${line}`]));
  }
  return { lines: read.unsent.length, wrong };
};

const checked = async (world: World, game: Game, item: EquippedItem) => {
  const copy = await copyOf(world, game, item);
  if (typeof copy === 'string') {
    return { lines: 0, wrong: [], unread: copy };
  }
  // A copy with no line at all, or of a kind no price is made for, is refused whatever it holds.
  const searched = searchedBy(world, game, copy.text);
  if ('refused' in searched) {
    const hasModifier = copy.read.hasModifier || item.rarity === 'NORMAL';
    const isWrong = (searched.refused === 'not-advanced') === hasModifier;
    return { lines: 0, wrong: isWrong ? [`${item.name}: ${searched.refused}`] : [] };
  }
  const out = await readable(world, game, copy);
  const named = await counted(world, game, copy);
  return {
    lines: out.lines + named.lines,
    wrong: [...out.wrong, ...named.wrong].map((text) => `${item.base}: ${text}`),
  };
};

const ENDINGS = { enchant: ' (enchant)', rune: ' (rune)', crafted: ' (crafted)' } as const;
const HEADERS = { fractured: '{ Fractured ', desecrated: '{ Desecrated ' } as const;

/** The PoE2 line as its copy has to show it: its text with the ending or under the header of its kind. */
const isShown = (text: string, line: ItemLine): boolean => {
  const kind = kindOf(line, 'poe2');
  const lines = text.split('\n');
  const ending = Object.entries(ENDINGS).find(([k]) => k === kind)?.[1] ?? '';
  const header = Object.entries(HEADERS).find(([k]) => k === kind)?.[1] ?? '';
  const wanted = line.text.split('\n').map((part) => `${part}${ending}`);
  return lines.some(
    (_, at) =>
      wanted.every((part, i) => lines[at + i] === part) && (lines[at - 1] ?? '').startsWith(header),
  );
};

const STATE_LINES = {
  corrupted: 'Corrupted',
  mirrored: 'Mirrored',
  sanctified: 'Sanctified',
} as const;

const marked = (text: string, mark: ItemLine['marks'][number]): ItemLine => ({
  text,
  section: 'explicit',
  understood: true,
  marks: [mark],
});

// Kept at this level for what the real Path of Building reads.
describe('an item of a PoE2 corpus build', () => {
  const opened: { world?: World } = {};
  const world = (): World => {
    if (opened.world === undefined) {
      throw new Error('the corpus was not read');
    }
    return opened.world;
  };
  const itemOf = (game: Game, base: string, name = ''): EquippedItem => {
    const item = world().items[game].find((i) => i.base === base && i.name.includes(name));
    if (item === undefined) {
      throw new Error(`the corpus holds no ${base}`);
    }
    return item;
  };
  beforeAll(async () => {
    opened.world = await openWorld();
  }, 2 * E2E_MS);

  it('has every line in its copy or among the lines not searched', async () => {
    const coat = itemOf('poe2', 'Adorned Coat');
    // The corpus has no crafted line: its coat has one here, beside its runes.
    const more = [
      marked('+31% to Lightning Resistance', 'crafted'),
      marked('+21 to Strength', 'fractured'),
    ];
    const made: EquippedItem = {
      ...{ ...coat, id: 'made' },
      ...{ states: ['corrupted'], lines: [...coat.lines, ...more] },
    };
    const lost: string[] = [];
    const seen = new Set<string>();
    for (const item of [...world().items.poe2, made]) {
      const copy = await copyOf(world(), 'poe2', item);
      if (typeof copy === 'string') {
        throw new Error(copy);
      }
      const kept = item.lines.filter((line) => !copy.leaveOut.includes(line.text));
      const states = item.states.map(
        (state) => Object.entries(STATE_LINES).find(([k]) => k === state)?.[1] ?? state,
      );
      lost.push(
        ...kept.filter((line) => !isShown(copy.text, line)).map((line) => line.text),
        ...states.filter((line) => !copy.text.split('\n').includes(line)),
      );
      kept.forEach((line) => seen.add(kindOf(line, 'poe2') ?? ''));
      item.states.forEach((state) => seen.add(state));
      kept.filter((l) => l.text.endsWith(' Charm Slots')).forEach(() => seen.add('Charm Slots'));
    }
    expect(lost).toEqual([]);
    // Each of these stood in a copy, or the test proves nothing of it.
    expect([...seen].toSorted((a, b) => (a < b ? -1 : 1))).toEqual([
      ...['Charm Slots', 'corrupted', 'crafted', 'desecrated', 'enchant', 'explicit'],
      ...['fractured', 'implicit', 'mirrored', 'rune', 'sanctified'],
    ]);
  });

  describe('and of a PoE1 one', () => {
    it.each([
      // PoB's own numbers: 277 physical and 15.5 lightning a hit at 1.34 attacks a second.
      ['poe2', 'Warmonger Bow', { 'item.physical_dps': 371, 'item.total_dps': 391 }],
      // 90 life and the runes' 75, 30 % resistance and the runes' 18.
      [
        'poe2',
        'Adorned Coat',
        {
          'item.evasion_rating': 974,
          'pseudo.pseudo_total_life': 165,
          'pseudo.pseudo_total_elemental_resistance': 48,
        },
      ],
      // 30 % lightning and the base's own 25 % cold.
      ['poe2', 'Sapphire Ring', { 'pseudo.pseudo_total_elemental_resistance': 55 }],
      // 56 and the base's own 30.
      ['poe1', 'Moonstone Ring', { 'pseudo.pseudo_total_energy_shield': 86 }],
      // PoB has three bases of it, the game one.
      ['poe1', 'Two-Stone Ring (Fire/Cold)', { 'pseudo.pseudo_total_life': 92 }],
    ] as const)('%s: the price check reads the %s whole', async (game, base, wanted) => {
      const copy = await copyOf(world(), game, itemOf(game, base));
      const read = typeof copy === 'string' ? copy : searchedBy(world(), game, copy.text);
      expect(read).toMatchObject({ numbers: wanted });
    });

    it.each(GAMES)(
      '%s: each line left out would have the copy refused, and one named as not searched changes no search',
      async (game) => {
        const found = [];
        for (const item of world().items[game]) {
          found.push(await checked(world(), game, item));
        }
        expect(found.flatMap(({ wrong }) => wrong)).toEqual([]);
        expect(found.filter(({ lines }) => lines > 0).length).toBeGreaterThan(
          game === 'poe1' ? 50 : 3,
        );
        // A name a player gave to a unique is in no table.
        const unread = found.flatMap((one) => ('unread' in one ? [one.unread] : []));
        expect(unread.filter((text) => !text.includes('line not read: '))).toEqual([]);
      },
      E2E_MS,
    );
  });
});
