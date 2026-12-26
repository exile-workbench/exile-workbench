// @layer module. Release-day rehearsal (PoE2 1.0, a new league named with spaces and capitals): POST /price through the
// price module as registered over a temp store (its real 48 h cache query), S8's view of each league's newest stored
// pass with pricing's `rateTableOf`, and S37's real fallback rates (`fallbackRatesOf`, `exchangeRateOf`), over a trade
// client whose market is scripted per check. Rates: none from any source, then a wild first exchange quote, then
// poe.ninja; the market: empty, then thin. S37 R1, R5, R9, R10, R13, D-S37-4; S4 R25-R29; S5 R14; S6 R14.
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  parseJson,
  PriceRefusalSchema,
  type CurrencyId,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { EXCHANGE_SERVABLE_MS } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { gameDataOf, NOW_MS, recorded, statsOf } from './recorded-market.testing.ts';
import {
  answerOf,
  firstHourWorld,
  passRow,
  releaseDayRigs,
  sixAsks,
  wildExchange,
  type World,
} from './release-day.testing.ts';
const NEW_LEAGUE = LeagueIdSchema.parse('Conquerors of Wraeclast');
const OLD_LEAGUE = LeagueIdSchema.parse('Standard');
const MINUTE_MS = 60_000;

const cur = (id: string): CurrencyId => CurrencyIdSchema.parse(id);

/** The recorded run's input in the configured league: GameData's own input, its league the request's. */
const gameDataIn = (): GameData => {
  const base = gameDataOf('poe2', statsOf(recorded()));
  return {
    ...base,
    buildInput: (request) => {
      const built = base.buildInput(request);
      return built.ok && built.value.kind === 'input'
        ? {
            ok: true,
            value: { ...built.value, input: { ...built.value.input, league: request.league } },
          }
        : built;
    },
  };
};

const LINE = '+3 to Level of all Conquest Skills';
/** `20.12.2026 13:00 UTC`, the form a warning names a time in. */
const utcText = (ms: number): string => {
  const [date = '', time = ''] = new Date(ms).toISOString().split('T');
  return `${date.split('-').toReversed().join('.')} ${time.slice(0, 5)} UTC`;
};
const WARNING = `1 line is not in the search, so the price ignores it: explicit line: ${LINE}`;
const REFUSED = 'unmapped lines: explicit line: +3 to Level of all Conquest Skills';

/** A copy with an unknown line, as game data builds it: partial only for the caller that opts in. */
const partialDataIn = (): GameData => {
  const base = gameDataIn();
  return {
    ...base,
    buildInput: (request) => {
      const built = base.buildInput(request);
      if (request.allowPartial !== true || !built.ok || built.value.kind !== 'input') {
        return { ok: false, error: { reason: 'unmapped-lines', error: REFUSED } };
      }
      const partial = { warnings: [WARNING], refused: REFUSED };
      return {
        ok: true,
        value: { ...built.value, rung0Hash: 'partial', warnings: [WARNING], partial },
      };
    },
  };
};

describe('release day: a PoE2 price check in a new league', () => {
  const started = releaseDayRigs();
  const rig = async (world: World, data: GameData = gameDataIn()) => started(world, data);

  it('hour one after the switch: the item priced in Standard is no cache hit and its rates price nothing; no-rates names poe.ninja, the digest and the exchange, 0 searches', async () => {
    const world: World = {
      league: OLD_LEAGUE,
      held: { digest: null, exchange: null },
      market: sixAsks(),
    };
    const r = await rig(world);
    await r.storePass(
      passRow(OLD_LEAGUE, {
        at: NOW_MS - MINUTE_MS,
        divineChaos: 400,
        exaltedPerDivine: 400,
        sha: 'a'.repeat(64),
      }),
    );
    const before = answerOf((await r.price()).body);
    expect(before).toMatchObject({
      league: OLD_LEAGUE,
      status: 'ok',
      cached: false,
      ratesFrom: { source: 'archived', bodySha256: 'a'.repeat(64) },
    });
    const searches = r.sent.length;
    expect(answerOf((await r.price()).body)).toMatchObject({ league: OLD_LEAGUE, cached: true });

    world.league = NEW_LEAGUE;
    const answer = await r.price();

    expect(answer.status).toBe(503);
    const refusal = parseJson(answer.body, PriceRefusalSchema, 'PriceRefusal');
    expect(refusal.ok && refusal.value.reason).toBe('no-rates');
    expect(refusal.ok && refusal.value.error).toBe(
      'no fresh poe2 rates (divine, exalted): poe.ninja: no servable PoE2 overview of the league; exchange digest: no hour held yet; trade exchange: not read yet',
    );
    expect(r.sent).toHaveLength(searches);
  });
  it('a wild first exchange quote prices in the new league with its warning; an empty market answers no-market, a thin one insufficient_data, each with no price, no 0 and no NaN', async () => {
    const world: World = {
      league: NEW_LEAGUE,
      held: wildExchange(NEW_LEAGUE, NOW_MS - MINUTE_MS),
      market: [],
    };
    const r = await rig(world);
    await r.storePass(
      passRow(OLD_LEAGUE, {
        at: NOW_MS - MINUTE_MS,
        divineChaos: 400,
        exaltedPerDivine: 400,
        sha: 'a'.repeat(64),
      }),
    );

    const empty = await r.price();

    expect(empty.status).toBe(200);
    expect(empty.body).not.toMatch(/NaN|Infinity/u);
    const emptyAnswer = answerOf(empty.body);
    expect(emptyAnswer).toMatchObject({
      league: NEW_LEAGUE,
      status: 'no-market',
      price: null,
      band: null,
      comparables: 0,
      ratesFrom: { source: 'trade-exchange' },
      rates: { divine: 100, exalted: 50 },
      shown: { price: null, band: null },
    });
    expect(emptyAnswer.warnings).toContain(
      `rates from 6 live trade exchange offers at ${utcText(NOW_MS - MINUTE_MS)}: neither poe.ninja nor the game's currency exchange has usable rates for ${NEW_LEAGUE} (poe.ninja: no servable PoE2 overview of the league)`,
    );

    // Open decision: on poe.ninja's rates a thin answer stays a 48 h cache hit (S5 R14), even on a league's day one.
    // 16 min later the exchange read is past its 15 min: the market is thin now.
    r.wall.set(NOW_MS + 16 * MINUTE_MS);
    world.held = wildExchange(NEW_LEAGUE, r.wall.nowMs() - MINUTE_MS);
    world.market = [
      { amount: 3, currency: cur('exalted') },
      { amount: 4, currency: cur('exalted') },
    ];
    const thin = await r.price();

    expect(thin.body).not.toMatch(/NaN|Infinity/u);
    expect(answerOf(thin.body)).toMatchObject({
      cached: false,
      status: 'insufficient_data',
      price: null,
      band: null,
      shown: { price: null, band: null },
    });
  });

  it('poe.ninja lists the new league later: the next check prices off its stored pass with no restart, the exchange-priced answer of before is no cache hit', async () => {
    const world: World = {
      league: NEW_LEAGUE,
      held: wildExchange(NEW_LEAGUE, NOW_MS - MINUTE_MS),
      market: sixAsks(),
    };
    const r = await rig(world);

    const first = answerOf((await r.price()).body);
    expect(first).toMatchObject({ status: 'ok', ratesFrom: { source: 'trade-exchange' } });

    r.wall.set(NOW_MS + EXCHANGE_SERVABLE_MS);
    await r.storePass(
      passRow(NEW_LEAGUE, {
        at: r.wall.nowMs() - MINUTE_MS,
        divineChaos: 60,
        exaltedPerDivine: 120,
        sha: 'b'.repeat(64),
      }),
    );
    const next = answerOf((await r.price()).body);

    expect(next).toMatchObject({
      cached: false,
      status: 'ok',
      ratesFrom: { source: 'archived', bodySha256: 'b'.repeat(64) },
      rates: { divine: 60, exalted: 0.5 },
    });
    expect(next.warnings.filter((w) => w.includes('live trade exchange'))).toEqual([]);
  });

  // The user's price check of a copy with an unknown line prices partial.
  it('a partial copy answers a price marked partial naming the line, every progress frame partial, recorded as its unmapped-lines refusal row with spend and item text, and the next ask searches again', async () => {
    const r = await rig(firstHourWorld(NEW_LEAGUE), partialDataIn());

    const first = answerOf((await r.price()).body);

    expect(first).toMatchObject({ status: 'ok', cached: false, partial: true });
    // One mechanism: the route's one line warning, the line named once in the whole answer.
    expect(first.warnings).toContain(WARNING);
    expect(first.warnings.join('\n').split(LINE)).toHaveLength(2);
    expect(r.rows.map((row) => [row.kind, row.refusal, row.rung0Hash, row.itemText])).toEqual([
      ['refused', 'unmapped-lines', 'partial', 'Rarity: Rare'],
    ]);
    expect([r.rows[0]?.searches, first.spend.searches > 0]).toEqual([first.spend.searches, true]);
    expect(r.frames.length).toBeGreaterThan(0);
    expect(r.frames.map((frame) => frame['partial'])).toEqual(r.frames.map(() => true));

    const searched = r.sent.length;
    expect(answerOf((await r.price()).body)).toMatchObject({ cached: false, partial: true });
    expect(r.sent.length).toBeGreaterThan(searched);
  });

  it('the agent door refuses the same copy unmapped-lines with the text it answered before, at no spend', async () => {
    const r = await rig(firstHourWorld(NEW_LEAGUE), partialDataIn());
    const agent = await r.askAgent('Rarity: Rare');

    expect(agent.ok ? null : [agent.error.reason, agent.error.error]).toEqual([
      'unmapped-lines',
      REFUSED,
    ]);
    expect(r.sent).toEqual([]);
  });

  // S5 R14 (14.12.2026): the pass names the rates of such an answer, not its price.
  it('an answer off trade listings stays a cache hit when a newer pass is stored and when none is servable', async () => {
    const r = await rig(firstHourWorld(NEW_LEAGUE));
    const passOf = (at: number, sha: string) =>
      passRow(NEW_LEAGUE, { at, divineChaos: 60, exaltedPerDivine: 120, sha: sha.repeat(64) });
    await r.storePass(passOf(NOW_MS - MINUTE_MS, 'b'));
    expect(answerOf((await r.price()).body)).toMatchObject({ cached: false, basis: 'band' });
    r.wall.set(NOW_MS + 60 * MINUTE_MS);
    await r.storePass(passOf(r.wall.nowMs() - MINUTE_MS, 'c'));
    expect(answerOf((await r.price()).body)).toMatchObject({ cached: true, basis: 'band' });
    r.wall.set(NOW_MS + 300 * MINUTE_MS);
    expect(answerOf((await r.price()).body)).toMatchObject({ cached: true, basis: 'band' });
  });
});
