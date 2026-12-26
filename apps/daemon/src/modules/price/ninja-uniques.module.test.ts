// @layer module. POST /price over the real PoE2 game data names poe.ninja's stored prices of the
// uniques an unidentified copy can be and, once a search found no market, of an identified unique; never as the price, in
// no stored row, and in no PoE1 answer. The composed daemon at the end counts what is sent: nothing.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  parsePriceAnswer,
  PriceAnswerSchema,
  type PriceAnswer,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CONTACT, localDaemons } from '../../../test/local-daemon.ts';
import type { Peers } from '../../define-module.ts';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import { MODULES } from '../../modules.ts';
import { gameDataDir, openPoe2GameData } from '../../start/game-data.testing.ts';
import { TEST_TIMEOUT_MS } from '../../start/plugins-daemon.testkit.ts';
import { headhunterPass } from '../../unique-pass.testing.ts';
import { memoryStore } from './ask-testing.ts';
import { uniquesOnBaseOf } from './ninja-uniques.ts';
import {
  gameDataBuilding,
  pricedRun,
  priceRouteServer,
  rulesRig,
  WORLD,
} from './poe1-ask.testing.ts';

const PORT = 17_869;
const TOKEN = 'a7'.repeat(32);
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-unique-unidentified.txt');
const NAMES = ['Headhunter', 'Waistgate', "Zerphi's Genesis"] as const;
const NOTHING_LISTED = 'No market: nothing comparable is listed right now.';
const QUIVER = `Item Class: Quivers
Rarity: Unique
Murkshaft
Toxic Quiver
--------
Requires: Level 39
--------
Item Level: 39
--------
{ Implicit Modifier — Chaos, Attack, Ailment }
27(20-30)% chance to Poison on Hit with Attacks
--------
{ Unique Modifier — Damage, Physical, Attack }
Adds 9(6-10) to 17(13-17) Physical Damage to Attacks
{ Unique Modifier — Mana }
Gain 11(10-15) Mana per enemy killed
{ Unique Modifier — Chaos, Ailment }
10(10-20)% increased Poison Duration
{ Unique Modifier — Chaos, Attack, Ailment }
23(20-30)% chance to Poison on Hit with Attacks
{ Unique Modifier }
Blind Targets when you Poison them — Unscalable Value
--------
Can only be equipped if you are wielding a Bow.
`;

type Read = ReturnType<NonNullable<Peers['uniquePrices']>>;
type Row = Extract<Read, { readonly state: 'ready' }>['prices'][string];

const row = (divines: number, more: object = {}): Row => ({
  ...{ divines, chaos: divines * 20, exalted: divines * 400 },
  ...{ listings: 7, thin: false, bases: 1, ...more },
});
const ready = (prices: Readonly<Record<string, Row>>): Read => ({
  ...{ state: 'ready', league: WORLD.league, downloadedAtMs: WORLD.now },
  prices,
});

/** The pricing run's run of a search that found nothing. */
const emptyRun = (): ReturnType<typeof pricedRun> => {
  const priced = pricedRun();
  return priced.ok
    ? {
        ok: true,
        value: {
          ...priced.value,
          ...{ game: 'poe2', status: 'no-market', price: null, divine: null, basis: null },
          ...{ band: null, info: null, floor: null, queryId: null, rung: null, comparables: 0 },
          warnings: [NOTHING_LISTED],
        },
      }
    : priced;
};

const route = priceRouteServer({ port: PORT, token: TOKEN });

describe("poe.ninja's prices of uniques on a price answer", () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };
  beforeAll(async () => {
    gameData = await openPoe2GameData();
  }, 120_000);
  afterEach(route.closeAll);

  type World = {
    /** What the stored pass answers; absent = no ninja module. */
    readonly read?: () => Read;
    readonly ran?: Parameters<typeof rulesRig>[1];
  };
  const asked = async ({ read, ran = emptyRun }: World, itemText: string, body: object = {}) => {
    const store = memoryStore({ readFails: false, nowMs: WORLD.now });
    const { paid, runs } = rulesRig(store, ran);
    const reads: [string, readonly string[], string | undefined][] = [];
    const failures: unknown[] = [];
    const common = { nowMs: () => WORLD.now, rng: () => 'c'.repeat(32), paid };
    const app = await route.serve({
      ...common,
      gameData,
      league: () => WORLD.league,
      trade: () => ({ collapse: 'api', currency: null, listed: null }),
      ninja: ninjaWith(archivedRates(WORLD.now)),
      uniquesOnBase: uniquesOnBaseOf({
        uniquePrices:
          read === undefined
            ? undefined
            : (game, names, base) => {
                reads.push([game, names, base]);
                return read();
              },
        unread: (error) => failures.push(error),
      }),
      recordAsk: store.pricing.recordAsk,
      poe1: {
        ...common,
        gameData: {
          ok: true,
          value: gameDataBuilding(() => ({
            ok: true,
            value: {
              ...{ kind: 'unique-candidates', base: 'Heavy Belt', rung0Hash: null },
              names: [...NAMES],
            },
          })),
        },
        league: () => WORLD.league,
        store: { ok: true, value: store.pricing },
        rates: () => archivedRates(WORLD.now),
      },
    });
    const sent = await route.post(app, { game: 'poe2', itemText, unit: 'exalted', ...body });
    const answer = sent.json<PriceAnswer>();
    return { status: sent.statusCode, answer, rows: store.rows, runs, reads, failures };
  };

  it('prices each candidate by name, dearest first, "from" only for a price of another base, and none for a name with no line', async () => {
    const priced = await asked(
      {
        read: () =>
          ready({
            Headhunter: null,
            Waistgate: row(0.00336),
            "Zerphi's Genesis": row(12.34, { bases: 3, offBase: true }),
          }),
      },
      BELT,
    );

    expect(priced.status).toBe(200);
    expect(priced.reads).toEqual([['poe2', NAMES, 'Heavy Belt']]);
    expect(priced.answer.candidatePrices).toEqual([
      { name: "Zerphi's Genesis", amount: 12.3, unit: 'divine', from: true },
      { name: 'Waistgate', amount: 1.3, unit: 'exalted' },
    ]);
    expect(priced.answer).toMatchObject({
      ...{ status: 'no-market', price: null, spend: { searches: 0, fetches: 0 } },
      uniqueCandidates: NAMES,
    });
    expect(parsePriceAnswer(priced.answer).ok).toBe(true);
    // The stored row is the run alone: a price of today is no part of it.
    expect(priced.rows).toHaveLength(1);
    expect(priced.rows[0]?.answer).not.toContain('candidatePrices');
    expect(priced.runs.n).toBe(0);
  });

  it('the only line of a name is "from" when it is of another base, and a line of the item base never is', async () => {
    const { answer } = await asked(
      {
        read: () =>
          ready({ Headhunter: row(9, { offBase: true }), Waistgate: row(3, { bases: 2 }) }),
      },
      BELT,
    );
    expect(answer.candidatePrices).toEqual([
      { name: 'Headhunter', amount: 9, unit: 'divine', from: true },
      { name: 'Waistgate', amount: 3, unit: 'divine' },
    ]);
  });

  it('a unique whose lines vary from copy to copy is marked so, never as "from": that is another base alone', async () => {
    const offBase = { offBase: true, linesVary: true };
    const read = () =>
      ready({ Headhunter: row(9, offBase), Waistgate: row(3, { linesVary: true }) });
    const { answer } = await asked({ read }, BELT);
    expect(answer.candidatePrices).toEqual([
      { name: 'Headhunter', amount: 9, unit: 'divine', from: true, linesVary: true },
      { name: 'Waistgate', amount: 3, unit: 'divine', linesVary: true },
    ]);
    expect(parsePriceAnswer(answer).ok).toBe(true);
  });

  it('with no module, no pass, no line, a pass of another league or a read that throws, both answers are as before, and the throw is told', async () => {
    const other = LeagueIdSchema.parse('Dusk');
    const boom = new Error('disk');
    const worlds: World[] = [
      { read: () => ({ state: 'no-pass', league: WORLD.league }) },
      { read: () => ready({}) },
      { read: () => ({ ...ready({ Waistgate: row(3), Murkshaft: row(3) }), league: other }) },
      {
        read: () => {
          throw boom;
        },
      },
    ];
    for (const text of [BELT, QUIVER]) {
      const before = await asked({}, text);
      expect(before.status).toBe(200);
      expect(Object.hasOwn(before.answer, 'candidatePrices')).toBe(false);
      for (const world of worlds) {
        const now = await asked(world, text);
        expect(now.answer).toEqual(before.answer);
        expect(now.reads).toHaveLength(1);
      }
    }
    expect((await asked(worlds[3] ?? {}, BELT)).failures).toEqual([boom]);
  });

  it("an identified unique nobody lists carries one line of poe.ninja's price and its listings, after the reason and never as the price", async () => {
    const quiver = async (price: Row) => asked({ read: () => ready({ Murkshaft: price }) }, QUIVER);
    const { answer, reads, rows } = await quiver(row(0.00652, { listings: 3815 }));

    expect(reads).toEqual([['poe2', ['Murkshaft'], 'Toxic Quiver']]);
    expect(answer.warnings).toEqual([
      NOTHING_LISTED,
      'poe.ninja prices it at 2.6 exalted, from 3815 listings',
    ]);
    expect(answer).toMatchObject({
      ...{ status: 'no-market', price: null, divine: null, band: null },
      shown: { price: null, band: null, info: null },
    });
    // The grading reads the stored run, which holds the pricing run's own warnings only.
    expect(rows.map((r) => r.answer?.includes('poe.ninja'))).toEqual([false]);

    const last = async (price: Row) => (await quiver(price)).answer.warnings.slice(1);
    expect(await last(row(2, { listings: 1 }))).toEqual([
      'poe.ninja prices it at 2 divine, from 1 listing',
    ]);
    expect(await last(row(2, { listings: null }))).toEqual(['poe.ninja prices it at 2 divine']);
    // Its lines differ from copy to copy: one price of them all, neither this copy's nor the lowest.
    expect(await last(row(2, { linesVary: true }))).toEqual([
      'poe.ninja prices it at 2 divine for a copy of any roll, from 7 listings',
    ]);
    // Another base's price is another item's.
    expect(await last(row(2, { offBase: true }))).toEqual([]);
  });

  it('reads no pass for a search that found a price, a rare item, an unidentified pick or a PoE1 ask', async () => {
    const read = () => ready({ Murkshaft: row(3), Waistgate: row(3) });
    const rare = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
    const priced = await asked({ read, ran: pricedRun }, QUIVER);
    const others = [
      priced,
      await asked({ read }, rare),
      await asked({ read }, BELT, { unidUnique: 'Waistgate' }),
      await asked({ read }, BELT, { game: 'poe1', unit: 'chaos' }),
    ];

    expect(others.map(({ status, reads }) => [status, reads])).toEqual(others.map(() => [200, []]));
    expect(others.map(({ answer }) => answer.candidatePrices)).toEqual(others.map(() => undefined));
    expect(others[3]?.answer).toMatchObject({ game: 'poe1', uniqueCandidates: NAMES });
  });
});

const USED = 'presence status jobs bank trade settings lifecycle ninja liquidity price'.split(' ');

describe('the composed daemon', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'prices the candidates from its stored pass and sends nothing',
    async () => {
      const sent: string[] = [];
      const options = {
        dataDir: await daemons.folder({ trade: { contact: CONTACT, poe2League: WORLD.league } }),
        http: async (url: string) => {
          sent.push(url);
          return Promise.reject(new Error('no network in tests'));
        },
        modules: MODULES.filter(({ name }) => USED.includes(name)),
        gameData: { dir: gameDataDir(), bundleUrl: await ensureEe2CoreBundle() },
      };
      // The first daemon stores the pass; the one asked starts over its file, as after a restart.
      const first = await daemons.start(options);
      const { clock, store } = first.ctx;
      const at = clock.nowMs() - 60_000;
      const stored = await store.ninja.insertPass(headhunterPass(WORLD.league, at));
      expect(stored.ok).toBe(true);
      expect(await first.stop()).toBe(0);
      const daemon = await daemons.start(options);
      const before = sent.length;

      const reply = await daemon.call('POST', '/price', {
        ...{ game: 'poe2', itemText: BELT, unit: 'exalted' },
      });
      for (let turn = 0; turn < 50; turn += 1) {
        await daemon.ctx.clock.sleep(0);
      }

      expect(reply.status, reply.text).toBe(200);
      const answer = parseJson(reply.text, PriceAnswerSchema, 'PriceAnswer');
      expect(answer.ok && answer.value).toMatchObject({
        candidatePrices: [{ name: 'Headhunter', amount: 9, unit: 'divine' }],
        spend: { searches: 0, fetches: 0 },
      });
      expect(sent.slice(before)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
