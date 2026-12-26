// @layer module. S19 D18, S5 R14: POST /price and the agent door over the real game data and S8's view of a stored, a held, an
// incomplete and a thin poe.ninja pass: an item with no exchange record is priced by its line, told what the pass lacks, or
// searched, and an answer off a pass is repeated only while that pass is held.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  parseJson,
  PriceRefusalSchema,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { beforeAll, describe, expect, it } from 'vitest';
import { openGameData } from '../../start/game-data.ts';
import { NOW_MS } from './recorded-market.testing.ts';
import { answerOf, firstHourWorld, passRow, releaseDayRigs } from './release-day.testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const LINEAGE_GEM = readFixture(
  'packages/game-data/test/fixtures/poe2/tfx/exchange-lineage-gem.txt',
);
const ALCHEMY = readFixture(
  'packages/game-data/test/fixtures/poe2/tfx/exchange-currency-alchemy.txt',
);
const LOGBOOK = readFixture('packages/game-data/test/fixtures/poe2/tfx/logbook-normal.txt');
const SOUL_CORE =
  'Item Class: Socketable\nRarity: Currency\nSoul Core of Vizoma\n--------\nStack Size: 1/10\n';
const NEW_LEAGUE = LeagueIdSchema.parse('Conquerors of Wraeclast');
const MINUTE_MS = 60_000;

describe('a price check of an item its poe.ninja pass may hold', () => {
  // One load for every test of the real data, read-only to them.
  let loaded: Result<GameData, string> = { ok: false, error: 'not loaded' };
  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    loaded = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  const rig = releaseDayRigs();

  const realData = (): GameData => {
    if (!loaded.ok) {
      throw new Error(loaded.error);
    }
    return loaded.value;
  };

  type Rig = Awaited<ReturnType<typeof rig>>;
  /** The copy asked at the user's door, then the agent's: each answer's status, basis and spend, or its refusal's text. */
  const bothDoors = async (r: Rig, itemText: string): Promise<readonly unknown[]> => {
    const owner = await r.price(itemText);
    const refusal = parseJson(owner.body, PriceRefusalSchema, 'PriceRefusal');
    const agent = await r.askAgent(itemText);
    return [
      refusal.ok ? refusal.value.error : answerOf(owner.body).status,
      agent.ok ? agent.value.status : agent.error.error,
    ];
  };
  const pass = (over: Partial<Parameters<typeof passRow>[1]> = {}) =>
    passRow(NEW_LEAGUE, {
      at: NOW_MS - MINUTE_MS,
      divineChaos: 60,
      exaltedPerDivine: 120,
      sha: 'b'.repeat(64),
      ...over,
    });
  const UNKNOWN_GEM = LINEAGE_GEM.replace("Ahn's Citadel", 'Nonesuch Lead');

  // S19 D18 (14.12.2026): a pass that cannot say yet is no pass without the line.
  it.each([
    {
      when: 'with its rates held',
      firstPass: { held: pass() },
      text: 'no poe.ninja Fragments, Abyss, UncutGems, LineageSupportGems, Essences, SoulCores, Idols, Runes, Ritual, Expedition, Delirium, Breach, Verisium, Forgemarks overview in the newest poe2 pass: the first PoE2 pass is still downloading',
    },
    {
      when: 'with nothing answered yet',
      firstPass: { waitMs: 20_000 },
      text: 'no fresh poe2 rates (divine, exalted): PoE2 rates are downloading, ready in about 50 s',
    },
  ])(
    'while the first pass downloads $when, a lineage gem, a logbook and a gem EE2 does not know are told so at both doors, at 0 searches',
    async ({ firstPass, text }) => {
      const r = await rig({ ...firstHourWorld(NEW_LEAGUE), firstPass }, realData());
      for (const itemText of [LINEAGE_GEM, LOGBOOK, UNKNOWN_GEM]) {
        expect(await bothDoors(r, itemText)).toEqual([text, text]);
      }
      expect(r.sent).toEqual([]);
    },
  );

  it('a stored pass that gave up a type never answers no-market nor not-ported for what that type may hold, and a gem the market sells is still searched', async () => {
    const world = firstHourWorld(NEW_LEAGUE);
    const r = await rig(world, realData());
    const readTypes = NINJA_EXCHANGE_TYPES.filter(
      (type) => type !== 'LineageSupportGems' && type !== 'Expedition',
    );
    await r.storePass(pass({ readTypes }));
    const lacking = 'no poe.ninja LineageSupportGems, Expedition overview in the newest poe2 pass';

    expect(await bothDoors(r, LOGBOOK)).toEqual([lacking, lacking]);
    expect(await bothDoors(r, UNKNOWN_GEM)).toEqual([lacking, lacking]);
    expect(r.sent).toEqual([]);
    expect(await bothDoors(r, LINEAGE_GEM)).toEqual(['ok', 'ok']);
    expect(r.sent.length).toBeGreaterThan(0);

    const empty = await rig({ ...firstHourWorld(NEW_LEAGUE), market: [] }, realData());
    await empty.storePass(pass({ readTypes }));
    expect(await bothDoors(empty, LINEAGE_GEM)).toEqual([lacking, lacking]);
  });

  // D18 (13.12.2026): the user's door and the agent's price a name of the newest pass with no trade call.
  it("a lineage support gem and a gem EE2 does not know price off the newest pass's lines, at 0 searches, at both doors", async () => {
    const r = await rig(firstHourWorld(NEW_LEAGUE), realData());
    const line = { type: 'LineageSupportGems', divines: 2, chaos: 120, thin: false } as const;
    await r.storePass(pass({ lines: { "Ahn's Citadel": line, 'Nonesuch Lead': line } }));
    const priced = { status: 'ok', basis: 'exchange', divine: 2, spend: { searches: 0 } };
    for (const itemText of [LINEAGE_GEM, UNKNOWN_GEM]) {
      expect(await r.askAgent(itemText)).toMatchObject({ ok: true, value: priced });
      expect(answerOf((await r.price(itemText)).body)).toMatchObject(priced);
    }
    expect(r.sent).toEqual([]);
  });

  // S19 D18 (14.12.2026): less than one unit traded at a thin line, so listings say more where the item has them.
  it('a thin line prices a soul core only when its search finds no market, at both doors, and a lineage gem with no search', async () => {
    const line = { type: 'SoulCores', divines: 2, chaos: 120, thin: true } as const;
    const thin = pass({ lines: { 'Soul Core of Vizoma': line, "Ahn's Citadel": line } });
    const seenAt = async (r: Rig, itemText: string) => {
      const { status, basis, warnings } = answerOf((await r.price(itemText)).body);
      const isThin = warnings.some((w) => w.startsWith('rarely traded'));
      return { status, basis, isThin, searched: r.sent.length > 0 };
    };

    const sold = await rig(firstHourWorld(NEW_LEAGUE), realData());
    await sold.storePass(thin);
    expect(await seenAt(sold, LINEAGE_GEM)).toEqual({
      status: 'ok',
      basis: 'exchange',
      isThin: true,
      searched: false,
    });
    expect(await seenAt(sold, SOUL_CORE)).toEqual({
      status: 'ok',
      basis: 'band',
      isThin: false,
      searched: true,
    });

    const unsold = await rig({ ...firstHourWorld(NEW_LEAGUE), market: [] }, realData());
    await unsold.storePass(thin);
    expect(await seenAt(unsold, SOUL_CORE)).toEqual({
      status: 'ok',
      basis: 'exchange',
      isThin: true,
      searched: true,
    });
    expect(unsold.rows.map((row) => [row.kind, row.status])).toEqual([
      ['run', 'no-market'],
      ['run', 'ok'],
    ]);
    expect(answerOf((await unsold.price(SOUL_CORE)).body).warnings).toContain(
      'the trade search before it found no market (searches: 1)',
    );
    expect(await bothDoors(unsold, SOUL_CORE)).toEqual(['ok', 'ok']);
  });

  // S5 R14 (14.12.2026): the price is the pass's own, so it is served again only while that pass is the one held.
  it.each([
    { what: 'a gem by its pass line', itemText: LINEAGE_GEM, refName: "Ahn's Citadel" },
    { what: 'a tagged currency', itemText: ALCHEMY, refName: 'Orb of Alchemy' },
  ])(
    '$what is a cache hit while its pass is held, priced off the newer pass at 0 searches once one is stored, and refused once no pass under three hours is',
    async ({ itemText, refName }) => {
      const line = { type: 'Currency', divines: 2, chaos: 120, thin: false } as const;
      const r = await rig(firstHourWorld(NEW_LEAGUE), realData());
      await r.storePass(pass({ lines: { [refName]: line } }));
      const chaosNow = async () => {
        const { cached, divine, spend } = answerOf((await r.price(itemText)).body);
        return { cached, divine, searches: spend.searches };
      };
      expect(await chaosNow()).toEqual({ cached: false, divine: 2, searches: 0 });
      expect(await chaosNow()).toEqual({ cached: true, divine: 2, searches: 0 });

      r.wall.set(NOW_MS + 60 * MINUTE_MS);
      const newer = { at: r.wall.nowMs() - MINUTE_MS, sha: 'c'.repeat(64) };
      await r.storePass(pass({ ...newer, lines: { [refName]: { ...line, chaos: 600 } } }));
      expect(await chaosNow()).toEqual({ cached: false, divine: 10, searches: 0 });
      expect(await chaosNow()).toEqual({ cached: true, divine: 10, searches: 0 });

      r.wall.set(NOW_MS + 300 * MINUTE_MS);
      expect((await r.price(itemText)).status).toBe(503);
      expect(r.sent).toEqual([]);
    },
  );

  // (S19 AC14 amend): EE2 aa52f640 carries no exchange tag for a gem any more.
  it("a lineage support gem copy with no pass line prices off a trade search by its type Ahn's Citadel, not corrupted, recorded with its item text", async () => {
    const r = await rig(firstHourWorld(NEW_LEAGUE), realData());

    const answer = answerOf((await r.price(LINEAGE_GEM)).body);

    expect(answer).toMatchObject({ status: 'ok', cached: false });
    expect(r.sent.length).toBeGreaterThan(0);
    const gemSearch = ['"type":"Ahn\'s Citadel"', '"corrupted":{"option":"false"}'];
    expect(r.sent.map((body) => gemSearch.every((part) => body.includes(part)))).toEqual(
      r.sent.map(() => true),
    );
    expect(r.rows.map((row) => [row.kind, row.itemText])).toEqual([['run', LINEAGE_GEM]]);
  });
});
