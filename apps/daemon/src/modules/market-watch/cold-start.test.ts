// @layer module (S6's real game-data over a corpus text, S4's real ladder, a fake S3 client, a test store). S12b R5,
// R12, AC28, AC30. buildListingInput (Task 14) is not on this branch: its port is buildInput over the item's text.
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readFixture } from '@exile-workbench/config/testing';
import {
  itemHash,
  ListingIdSchema,
  PRICE_RUN_VERSION,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import { LISTING_INPUT_VERSION, type GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import {
  PRICING_RULES_VERSION,
  queueOf,
  REPRICE_WINDOW_MS,
  runPricing,
  type PricingRefusal,
} from '@exile-workbench/pricing';
import type { Store } from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import { migrationFolders } from '../../migration-folders.ts';
import { openGameData } from '../../start/game-data.ts';
import { depsOf, ITEM, listingOf, recordLine, type Seen } from './cold-start.testing.ts';
import { coldStart, listingOfRecord, type ColdStartDeps } from './cold-start.ts';
import { drive } from './market-watch-fakes.ts';
import { ownAccountsKey } from './own-key.ts';
import { buildListingInputOf, queueReadsOf, type BuildListingInput } from './store-adapter.ts';
import { id, NOW, queueLeague } from './tick-queue.testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const LEAGUE = queueLeague();
const MINE = id(1);
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
// One of S12b Task 13's recorded pairs (the user's own listing), archived as a fetch line's result[0].
const PAIR = readFixture(
  'packages/game-data/test/fixtures/poe2/listings/kraken-loop-pearl-ring.fetch.json',
);
const PAIR_ID = ListingIdSchema.parse(/"id":"([0-9a-f]+)"/.exec(PAIR)?.[1] ?? '');
const pairLine = (row: string) =>
  JSON.stringify({ v: 1, kind: 'fetch', body: `{"result":[${row}]}` });

/** S4's driver stand-in for the refusal cases: one search through its deps, then the given answer. */
const pricingOf =
  (answer: Result<PriceRun, PricingRefusal>): typeof runPricing =>
  async (_input, _ctx, deps) => {
    await deps.search('{"query":{}}', deps.signal);
    return answer;
  };

const runsOf = (store: Store) => {
  const view = store.marketWatch.queueView(LEAGUE);
  return view.ok ? view.value.runs(MINE) : null;
};

describe('cold start', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };
  const asked: unknown[] = [];

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  /** buildListingInput's stand-in: S6's buildInput over the belt's item text, the listing it was asked recorded. */
  const build: BuildListingInput = (req) => {
    asked.push(req.listing);
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    return gameData.value.buildInput({
      itemText: BELT,
      unidUnique: null,
      league: req.league,
      trade: req.trade,
    });
  };

  it("a listing with no run reads its listing JSON from the archive at resultIndex, calls buildListingInput, runs S4's ladder with every acquire at background and writes a kind run row of origin market-watch whose item_hash is the sha1 of the item JSON and one runs row of kind cold-start", async () => {
    expect(listingOfRecord(recordLine(), 1)).toEqual({
      ok: true,
      value: { listing: { id: MINE, listing: {}, item: ITEM }, itemText: JSON.stringify(ITEM) },
    });
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const seen: Seen[] = [];
    asked.length = 0;
    const result = await drive(mono, coldStart(listingOf(), depsOf(store, { seen, build })));
    expect(result).toMatchObject({ kind: 'wrote', pass: 'cold-start' });
    expect(asked).toEqual([{ id: MINE, listing: {}, item: ITEM }]);
    // S4's real ladder: at least one search, every request at background from market-watch.
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((s) => `${s.priority} ${s.origin}`))).toEqual(
      new Set(['background market-watch-poe2']),
    );
    const runs = runsOf(store);
    expect(runs?.map((r) => r.kind)).toEqual(['cold-start']);
    const rows = store.pricing.checksByIds((runs ?? []).map((r) => r.checkId));
    expect(rows.ok ? rows.value[0] : null).toMatchObject({
      kind: 'run',
      itemText: JSON.stringify(ITEM),
      itemHash: itemHash(JSON.stringify(ITEM)),
      answerV: PRICE_RUN_VERSION,
      rulesV: PRICING_RULES_VERSION,
      ownKey: ownAccountsKey([]),
    });
    await drive(mono, store.close());
  });

  it('a buildListingInput refusal writes a refused row and a runs row with a null status, a no-market run writes its run row, and either leaves the listing out of the queue for 172800000 ms', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const warned: unknown[] = [];
    const refused = await drive(
      mono,
      coldStart(
        listingOf(),
        depsOf(store, {
          seen: [],
          warned,
          build: () => ({
            ok: false,
            error: { reason: 'not-ported', cause: 'unreadable-listing', error: 'no map for it' },
          }),
        }),
      ),
    );
    expect(refused).toMatchObject({ kind: 'wrote', pass: 'cold-start', verdict: null });
    const runs = runsOf(store);
    expect(runs?.map((r) => [r.kind, r.status])).toEqual([['cold-start', null]]);
    const rows = store.pricing.checksByIds((runs ?? []).map((r) => r.checkId));
    expect(rows.ok ? rows.value.map((r) => [r.kind, r.refusal, r.rulesV]) : null).toEqual([
      ['refused', 'unreadable-listing', LISTING_INPUT_VERSION],
    ]);
    expect(warned).toEqual([
      { listingId: MINE, refusal: 'unreadable-listing', error: 'no map for it' },
    ]);

    // The fake client answers every search empty: S4's real ladder ends no-market and writes its run row.
    const second = await drive(mono, coldStart(listingOf(), depsOf(store, { seen: [], build })));
    expect(second).toMatchObject({ kind: 'wrote', pass: 'cold-start' });
    expect(runsOf(store)?.map((r) => [r.kind, r.status])).toEqual([
      ['cold-start', 'no-market'],
      ['cold-start', null],
    ]);
    const view = store.marketWatch.queueView(LEAGUE);
    if (!view.ok) {
      throw new Error('queueView failed');
    }
    const reads = queueReadsOf(view.value);
    expect(queueOf([listingOf()], reads, NOW + REPRICE_WINDOW_MS - 1)).toEqual([]);
    expect(queueOf([listingOf()], reads, NOW + REPRICE_WINDOW_MS + 1)).toHaveLength(1);
    await drive(mono, store.close());
  });

  it.each([
    [
      'an item of the currency exchange',
      'exchange-kind',
      readFixture('packages/game-data/test/fixtures/poe2/tfx/exchange-currency-alchemy.txt'),
    ],
    [
      'a stack above one, whose ask may be for one piece or for all,',
      'stack-ask',
      'Item Class: Socketable\nRarity: Currency\nSoul Core of Vizoma\n--------\nStack Size: 5/10\n',
    ],
  ])('AC43: %s ends in a refused row %s, with no search', async (_kind, refusal, itemText) => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const seen: Seen[] = [];
    const buildText: BuildListingInput = ({ league, trade }) => {
      if (!gameData.ok) {
        throw new Error(gameData.error);
      }
      return gameData.value.buildInput({ itemText, unidUnique: null, league, trade });
    };
    await drive(mono, coldStart(listingOf(), depsOf(store, { seen, build: buildText })));
    const rows = store.pricing.checksByIds((runsOf(store) ?? []).map((r) => r.checkId));
    expect(rows.ok ? rows.value.map((r) => [r.kind, r.refusal]) : null).toEqual([
      ['refused', refusal],
    ]);
    expect(seen).toEqual([]);
    await drive(mono, store.close());
  });

  it('an archive read Err defers with reason archive and a runPricing Err defers with its kind, writing no row', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const missing = await drive(
      mono,
      coldStart(listingOf(), depsOf(store, { seen: [], build, archiveFails: true })),
    );
    expect(missing).toMatchObject({ kind: 'missed', miss: 'archive' });
    const refusal: PricingRefusal = {
      kind: 'trade-error',
      error: 'Invalid query',
      retryAfterMs: null,
      spend: { searches: 1, fetches: 0 },
      steps: [],
    };
    const errd = await drive(
      mono,
      coldStart(
        listingOf(),
        depsOf(store, { seen: [], build, pricing: pricingOf({ ok: false, error: refusal }) }),
      ),
    );
    expect(errd).toMatchObject({
      kind: 'missed',
      miss: 'pricing',
      detail: 'trade-error: Invalid query',
    });
    expect(runsOf(store)).toEqual([]);
    await drive(mono, store.close());
  });

  it('with no buildListingInput the cold start answers miss no-input and writes nothing: no row, no runs row, no deferral, no request', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const seen: Seen[] = [];
    let archiveReads = 0;
    const deps = depsOf(store, { seen, build: null });
    const counted: ColdStartDeps = {
      ...deps,
      ports: {
        ...deps.ports,
        archiveRead: async (ref) => {
          archiveReads += 1;
          return deps.ports.archiveRead(ref);
        },
      },
    };
    const result = await drive(mono, coldStart(listingOf(), counted));
    expect(result).toMatchObject({ kind: 'missed', miss: 'no-input' });
    expect([seen.length, archiveReads]).toEqual([0, 0]);
    expect(runsOf(store)).toEqual([]);
    const view = store.marketWatch.queueView(LEAGUE);
    expect(view.ok ? view.value.deferral(MINE) : 'unread').toBeNull();
    await drive(mono, store.close());
  });

  it("E-S12b-6: with game data's buildListingInput a listing with no stored run is priced from its recorded fetch row (a committed pair), a row with an item member no recorded row carried writes a refused not-ported row (R5), and game data that did not load answers miss no-input", async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const seen: Seen[] = [];
    const mine = listingOf(PAIR_ID, 0);
    const pass = async (row: string, built = buildListingInputOf(gameData), s: Seen[] = []) =>
      drive(mono, coldStart(mine, depsOf(store, { seen: s, build: built, line: pairLine(row) })));
    expect(await pass(PAIR, undefined, seen)).toMatchObject({ kind: 'wrote', pass: 'cold-start' });
    expect(seen.length).toBeGreaterThan(0);
    const unknown = PAIR.replace('"item":{', '"item":{"unseen":true,');
    expect(unknown).not.toBe(PAIR);
    expect(await pass(unknown)).toMatchObject({ kind: 'wrote', verdict: null });
    const view = store.marketWatch.queueView(LEAGUE);
    const rows = store.pricing.checksByIds(
      (view.ok ? view.value.runs(PAIR_ID) : []).map((r) => r.checkId),
    );
    const kinds = rows.ok ? rows.value.map((r) => `${r.kind} ${r.status ?? 'null'}`) : [];
    expect(new Set(kinds)).toEqual(new Set(['refused null', 'run no-market']));
    const noData = await pass(PAIR, buildListingInputOf({ ok: false, error: 'no bundle' }));
    expect(noData).toMatchObject({ kind: 'missed', miss: 'no-input' });
    await drive(mono, store.close());
  });

  it("the liquidity dep's view of the league and the input's category reaches S4's run context, and an unreadable read reaches it as liquidityError", async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const learned = new Map([['explicit.stat_1', { ewma: 0.5, samples: 3 }]]);
    const contexts: Parameters<typeof runPricing>[1][] = [];
    const asked: (string | null)[][] = [];
    const spy: typeof runPricing = async (input, ctx, deps) => {
      contexts.push(ctx);
      return runPricing(input, ctx, deps);
    };
    const withLiquidity = (read: () => ReturnType<NonNullable<ColdStartDeps['liquidity']>>) => ({
      ...depsOf(store, { seen: [], build, pricing: spy }),
      liquidity: (league: string, category: string | null) => {
        asked.push([league, category]);
        return read();
      },
    });
    await drive(
      mono,
      coldStart(
        listingOf(),
        withLiquidity(() => ({ view: learned })),
      ),
    );
    await drive(
      mono,
      coldStart(
        listingOf(),
        withLiquidity(() => ({ unreadable: 'store.read' })),
      ),
    );
    expect(asked.map(([league]) => league)).toEqual([LEAGUE, LEAGUE]);
    expect(asked[0]?.[1]).toBe(asked[1]?.[1]);
    expect(contexts.map((c) => [c.liquidity, c.liquidityError])).toEqual([
      [learned, undefined],
      [null, 'store.read'],
    ]);
    await drive(mono, store.close());
  });

  it("M2 review A-W2: the cold start's run context carries priority background, so S13's oracle skips it", async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const contexts: Parameters<typeof runPricing>[1][] = [];
    const spy: typeof runPricing = async (input, ctx, deps) => {
      contexts.push(ctx);
      return runPricing(input, ctx, deps);
    };
    await drive(mono, coldStart(listingOf(), depsOf(store, { seen: [], build, pricing: spy })));
    expect(contexts.map((c) => c.priority)).toEqual(['background']);
    await drive(mono, store.close());
  });

  it("M2 review A-W4: the game data's pseudo tables reach the cold start's run context, and none when game data answers null", async () => {
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    const tables = gameData.value.pseudoTables();
    expect(tables).not.toBeNull();
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const contexts: Parameters<typeof runPricing>[1][] = [];
    const spy: typeof runPricing = async (input, ctx, deps) => {
      contexts.push(ctx);
      return runPricing(input, ctx, deps);
    };
    const base = depsOf(store, { seen: [], build, pricing: spy });
    await drive(mono, coldStart(listingOf(), { ...base, pseudoTables: () => tables }));
    await drive(mono, coldStart(listingOf(), { ...base, pseudoTables: () => null }));
    expect(contexts.map((c) => 'pseudoTables' in c)).toEqual([true, false]);
    expect(contexts[0]?.pseudoTables).toBe(tables);
    await drive(mono, store.close());
  });
});
