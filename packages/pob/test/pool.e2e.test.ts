// @layer e2e. Every command on the real PoB, with what it writes, what it connects to and how its engines run.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { constants, getPriority, setPriority } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ForkFn } from '../src/engine/node-process.ts';
import { marketBench, type MarketBench } from '../src/commands/market.testkit.ts';
import { POB_COMMANDS, type CommandAnswer } from '../src/index.ts';
import { seenListing, stored } from '../src/market/listings/listings.testkit.ts';
import { madeSearch } from '../src/market/market.testkit.ts';
import { watchDoors, type Seen } from './closed-doors.testkit.ts';
import { fileOf, xmlOf } from './corpus.testkit.ts';
import { socketsOf } from './explain-request.testkit.ts';
import {
  pobDir,
  withFolder,
  withPobIn,
  type Answered,
  type Opened,
  ofCharacter,
} from './pob.testkit.ts';

const COMMANDS_MS = loadScaledMs(60_000);

const urlOf = (path: string): string => pathToFileURL(join(import.meta.dirname, path)).href;
const WATCHED_ENGINE = urlOf('watched-engine.ts');
const NETWORK_GUARD = urlOf('../../config/testing/network-guard.ts');

const CORPUS = { poe2: 'p2-made-two-sets', poe1: 'p1-vortex' } as const;
const ring = (game: Game): string =>
  `Rarity: RARE\nTrial Loop\n${game === 'poe1' ? 'Coral' : 'Iron'} Ring\nImplicits: 0\n+60 to maximum Life`;

const RunIdSchema = z.object({ run_id: z.string() });

/**
 * One call of every command on a build of the game, an item text of the caller in three of them. The market and the
 * character doors answer what was recorded: those stand behind ports and are the daemon's.
 */
const callAll = async (
  pob: Opened,
  game: Game,
  { listings }: MarketBench['deps'],
): Promise<readonly (readonly [string, CommandAnswer])[]> => {
  const told: (readonly [string, CommandAnswer])[] = [];
  const call = async (name: string, args: unknown): Promise<Answered> => {
    const answer = await pob.answered(name, args);
    told.push([name, answer]);
    return answer;
  };
  const id = await pob.made('load', { xml: ofCharacter(fileOf(CORPUS[game])) });
  const item = { kind: 'item', slot: 'Ring 1', text: ring(game) };
  await call('load', { xml: xmlOf(CORPUS[game]) });
  await call('builds', {});
  await call('stats', { build_id: id });
  await call('show', { build_id: id, part: 'items' });
  await call('check-config', { build_id: id, only: ['enemyIsBoss'] });
  await call('try', { build_id: id, changes: [item] });
  const ranked = await call('rank', {
    build_id: id,
    candidates: [{ changes: [item] }, { changes: [{ kind: 'empty', slot: 'Amulet' }] }],
  });
  await call('run', RunIdSchema.parse(ranked.data));
  await call('plan', { build_id: id, points: 1 });
  await call('change', { build_id: id, changes: [item] });
  const boss = [{ kind: 'config', option: 'enemyIsBoss', value: 'Uber' }];
  const other = await pob.made('change', { build_id: id, changes: boss });
  await call('compare', { build_id: id, other_build_id: other, pieces: 'no' });
  await call('carry', { build_id: id, from_build_id: other });
  await call('defence', { build_id: id });
  await call('characters', { game });
  await call('upgrades', { build_id: id, slot: 'Ring 1' });
  const query = { stats: [{ type: 'and', filters: [{ id: 'explicit.stat_3299347043' }] }] };
  await call('search', { build_id: id, slot: 'Ring 1', query });
  await call('outfit', { build_id: id, slots: ['Ring 1'], budget: 1 });
  await call('listing', { item_id: await stored(listings, seenListing({}, game)) });
  await call('price', { text: ring(game), game });
  await call('guide', { build_id: id, guide_build_id: other });
  await call('state', { build_id: id, state_build_id: other });
  await call('save', { build_id: id, name: 'kept' });
  await call('export', { build_id: id });
  await call('why', { build_id: id, output: 'Life' });
  return told;
};

/** What to do about each command `callAll` leaves out. */
const leftOut = (told: readonly (readonly [string, CommandAnswer])[]): readonly string[] =>
  POB_COMMANDS.filter(({ name }) => told.every(([called]) => called !== name)).map(
    ({ name }) =>
      `the command ${name} is called by no test of its writes and sockets: add \`await call('${name}', { build_id: id })\` with its arguments to \`callAll\` in pool.e2e.test.ts`,
  );

/** Each search finds the same two listings, as each one found is measured, and the site knows none of the lines: no item here was recorded. */
const tradeSite = (): MarketBench => {
  const bench = marketBench();
  const listings = [1, 2].map((amount) => ({
    ...{ id: `found${String(amount)}`, amount, currency: 'divine', divine: amount },
  }));
  bench.market.search.standing(({ game }) =>
    madeSearch({ game, queryId: 'q', total: listings.length, listings }),
  );
  bench.market.itemFilters.standing(() => ({ ok: true, stats: [], unmapped: [] }));
  return bench;
};

const SeenSchema: z.ZodType<Seen> = z.object({
  what: z.enum(['on', 'write', 'socket']),
  detail: z.string(),
});

const seenOf = (line: string): Seen => {
  const read = parseJson(line, SeenSchema, 'a line of the doors');
  if (!read.ok) {
    throw new Error(`no line of the doors: ${line}`);
  }
  return read.value;
};

/** Under `pob` in the data folder. The first four get a file of these calls, the others only of a long code or a replaced save. */
const USED = ['builds', 'items', 'lines', 'saves'] as const;
const ALLOWED = [...USED, 'exports', 'copies'] as const;

type Watched = {
  readonly answers: Awaited<ReturnType<typeof callAll>>;
  /** Each path that was written, in this process and in every engine, the test's own folder as `data` or `his`. */
  readonly written: readonly string[];
  readonly sockets: readonly string[];
  readonly engines: number;
  readonly priorities: readonly number[];
  /** PoB's own folder before and after. */
  readonly pobFolder: readonly [readonly string[], readonly string[]];
};

/** PoB's own folder, where its settings, builds and logs would stand: a write inside Lua passes no function of node. */
const pobFiles = (game: Game): readonly string[] => {
  const dir = join(pobDir(game), 'src');
  return readdirSync(dir).map((name) => `${name} ${String(statSync(join(dir, name)).mtimeMs)}`);
};

/** Every command with each file write and each socket of this process and of the engines told. */
const watchedCalls = async (game: Game, sockets: 'open' | 'refused'): Promise<Watched> =>
  await withFolder(async (logs) => {
    const log = join(logs, 'doors.txt');
    const watcher = new URL(WATCHED_ENGINE);
    watcher.search = new URLSearchParams({ log }).toString();
    // The guard throws at a connect. This process has it at all times, as every test has.
    const preloads = [watcher.href, ...(sockets === 'refused' ? [NETWORK_GUARD] : [])];
    const flags = preloads.flatMap((url) => ['--import', url]);
    const children: ReturnType<ForkFn>[] = [];
    const fork: ForkFn = (file, args, options) => {
      const child = spawnTracked(process.execPath, [...flags, file, ...args], options);
      // A test run that is below normal itself hands that on to its children: the engine has to do it by itself.
      setPriority(child.pid ?? -1, constants.priority.PRIORITY_NORMAL);
      children.push(child);
      return child;
    };
    const own: Seen[] = [];
    const nativeSockets: string[] = [];
    const priorities: number[] = [];
    return await withFolder(async (dir) => {
      const before = pobFiles(game);
      const his = join(dir, 'his');
      const market = tradeSite();
      const back = watchDoors((seen) => own.push(seen));
      const calls = withPobIn(
        join(dir, 'data'),
        async (pob) => {
          const told = await callAll(pob, game, market.deps);
          // PoB's own libraries open a socket past node.
          for (const { pid } of children) {
            nativeSockets.push(...(await socketsOf(pid ?? -1)));
            priorities.push(getPriority(pid));
          }
          return told;
        },
        {
          ...{ fork, buildsFolders: { poe1: his, poe2: his }, market },
        },
      );
      const answers = await calls.finally(back);
      const ofEngines = readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map(seenOf);
      const detailsOf = (what: Seen['what']): readonly string[] =>
        [...own, ...ofEngines].filter((each) => each.what === what).map(({ detail }) => detail);
      return {
        answers,
        written: detailsOf('write').map((path) => relative(dir, path)),
        sockets: [...detailsOf('socket'), ...nativeSockets],
        engines: detailsOf('on').length,
        priorities,
        pobFolder: [before, pobFiles(game)],
      };
    });
  });

/** Makes a thing at the first call and gives every later one the same. */
const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let held: Promise<T> | null = null;
  return async () => {
    held ??= make();
    return await held;
  };
};
/**
 * One run of every command is some 20 s: the tests of the file read the same two. In PoE2 a socket would open and be seen, in
 * PoE1 the engine's connect throws and every command has to answer all the same.
 */
const runs = {
  poe2: once(async () => await watchedCalls('poe2', 'open')),
  poe1: once(async () => await watchedCalls('poe1', 'refused')),
} as const;

// One after another: the watcher stands in front of the disk calls of this whole process.
describe.each(['poe2', 'poe1'] as const)('every command, %s', (game) => {
  it(
    'writes nothing outside builds and items, and the folders of lines and saves',
    async () => {
      const { answers, engines, written, pobFolder } = await runs[game]();
      const own = (folder: string): string => join('data', 'pob', folder);
      const isIn = (folder: string, path: string): boolean =>
        path === folder || path.startsWith(`${folder}${sep}`);
      const inside = [...ALLOWED.map(own), join('his', 'Exile Workbench')];
      const used = [...USED.map(own), join('his', 'Exile Workbench')];

      expect(leftOut(answers)).toEqual([]);
      expect(engines).toBe(1);
      // A file in each, not the folder alone: a watcher that misses the writes of files is seen here.
      const files = written.filter((path) => !used.includes(path));
      expect(used.filter((folder) => !files.some((path) => isIn(folder, path)))).toEqual([]);
      expect(written.filter((path) => !inside.some((folder) => isIn(folder, path)))).toEqual([]);
      expect(pobFolder[1]).toEqual(pobFolder[0]);
    },
    COMMANDS_MS,
  );

  it(
    'opens no socket, and its engine runs below normal priority',
    async () => {
      const { engines, sockets, priorities } = await runs[game]();

      expect(engines).toBe(1);
      expect(sockets).toEqual([]);
      expect(priorities).toEqual([constants.priority.PRIORITY_BELOW_NORMAL]);
    },
    COMMANDS_MS,
  );
});
