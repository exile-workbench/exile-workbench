// @layer module. S31 R9, AC9: GET /hub/data/economy/lines?game=poe1 through createServer's guards and inject, over the stored
// ninja-poe1 pass as the ninja-poe1 peer hands it, split and rates by the production derivations (a module shares no code: the
// pass store itself is read in the e2e).
import {
  ApiErrorSchema,
  EconomyAnswerSchema,
  LeagueIdSchema,
  parseJson,
  type LeagueId,
} from '@exile-workbench/contracts';
import { poe1RatesOf, splitDense } from '@exile-workbench/pricing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoredDense } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { registerEconomyRoute, type EconomyRouteDeps } from './routes-hub-economy.ts';

const PORT = 17864;
const TOKEN = 'e6'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const T0 = 1_800_000_000_000;
const URL_LINES = '/hub/data/economy/lines';
// A quiet PoE2 daemon's answer, as S15c's route answers it.
const POE2_EMPTY =
  '{"ok":true,"league":"Standard","state":"no-pass","pass":null,"divineChaos":null,"exaltedChaos":null,"categories":[],"matched":0,"rows":[]}';

const league = (): LeagueId => LeagueIdSchema.parse('Mercenaries');

// poe.ninja's compact wire form: a pretty body holds no block marker (D-S23X-4).
const bodyOf = (): string =>
  JSON.stringify({
    itemOverviews: [
      {
        type: 'Currency',
        lines: [
          { name: 'Divine Orb', chaos: 200, graph: [0, 1, 2] },
          { name: 'Mirror of Kalandra', chaos: 400, graph: [null, 0, 12.5] },
          { name: 'Worthless', chaos: 0 },
        ],
      },
      {
        type: 'SkillGem',
        lines: [
          { name: 'Awakened Enlighten Support', chaos: 900, variant: '1' },
          { name: 'Awakened Enlighten Support', chaos: 950, variant: '5' },
          { name: 'Awakened Enlighten Support', chaos: 1, variant: '1' },
        ],
      },
      { type: 'Scarab', lines: [{ name: 'Gilded Scarab', chaos: 7 }] },
    ],
  });

const stored = (id: number, body: string): StoredDense => {
  const split = splitDense(body);
  const ts = T0 + id;
  const from = { source: 'archived', downloadedMs: ts, bodySha256: 'e'.repeat(64) } as const;
  return {
    id,
    league: league(),
    body,
    ts,
    pass: { split, rates: poe1RatesOf(split, from), downloadedMs: ts },
  };
};

const answerOf = (res: LightMyRequestResponse) => {
  const parsed = parseJson(res.body, EconomyAnswerSchema, 'reply');
  if (!parsed.ok) {
    throw new Error(`reply ${String(res.statusCode)} does not parse: ${res.body}`);
  }
  return parsed.value;
};

describe('GET /hub/data/economy/lines poe1', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  const appOver = async (poe1: EconomyRouteDeps['poe1']) => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerEconomyRoute(app, {
      notBeforeMs: () => null,
      linesVary: () => false,
      newest: () => ({ ok: true, value: [] }),
      league: () => LeagueIdSchema.parse('Standard'),
      yieldTurn: async () => Promise.resolve(),
      ...(poe1 === undefined ? {} : { poe1 }),
    });
    return async (query = ''): Promise<LightMyRequestResponse> =>
      app.inject({ method: 'GET', url: `${URL_LINES}${query}`, headers: AUTH });
  };

  // The route over one stored pass, replaced by `put`.
  const over = async (body: string | null, at: LeagueId | null = league()) => {
    let latest = body === null ? null : stored(1, body);
    const get = await appOver(() => ({
      ok: true,
      value: { latest: (asked) => (asked === league() ? latest : null), league: () => at },
    }));
    return {
      get,
      put: (next: string): void => {
        latest = stored(2, next);
      },
    };
  };

  it("over a stored ninja-poe1 fixture pass with a divine rate of 200 a line of 400 chaos answers chaos 400 with divineChaos 200 and exaltedChaos null, its 7-day series from graph, variant or null, thin false, S15c's filters, sort and paging apply, game absent answers byte-equal to the S15c route test's recorded answers, game poe3 is 400, and storeFor poe1 Err is 503 PoE1 store unavailable", async () => {
    const { get } = await over(bodyOf());
    const ready = answerOf(await get('?game=poe1'));
    expect(ready).toMatchObject({
      league: 'Mercenaries',
      state: 'ready',
      pass: { id: 1, ts: T0 + 1, downloadedMs: T0 + 1 },
      divineChaos: 200,
      exaltedChaos: null,
      categories: [
        { category: 'Currency', lines: 2, thin: 0 },
        { category: 'SkillGem', lines: 2, thin: 0 },
        { category: 'Scarab', lines: 1, thin: 0 },
      ],
      matched: 5,
    });
    // The worthless line and the repeated gem key are left out; a block the pricer has no namespace for is listed.
    expect(ready.rows.map((r) => [r.name, r.variant, r.chaos])).toEqual([
      ['Awakened Enlighten Support', '5', 950],
      ['Awakened Enlighten Support', '1', 900],
      ['Mirror of Kalandra', null, 400],
      ['Divine Orb', null, 200],
      ['Gilded Scarab', null, 7],
    ]);
    expect(ready.rows[2]).toEqual({
      category: 'Currency',
      name: 'Mirror of Kalandra',
      variant: null,
      chaos: 400,
      last7Pct: 12.5,
      series: [null, 0, 12.5],
      thin: false,
    });
    expect(ready.rows[0]).toMatchObject({ last7Pct: null, series: [] });

    const filtered = answerOf(
      await get('?game=poe1&category=SkillGem&sort=chaos&dir=asc&limit=1&offset=1'),
    );
    expect([filtered.matched, filtered.rows.map((r) => r.chaos)]).toEqual([2, [950]]);
    expect(answerOf(await get('?game=poe1&q=mirror&minChaos=300')).matched).toBe(1);

    const absent = await get();
    expect([absent.statusCode, absent.body]).toEqual([200, POE2_EMPTY]);
    expect((await get('?game=poe2')).body).toBe(POE2_EMPTY);
    expect((await get('?game=poe3')).statusCode).toBe(400);

    const down = await appOver(() => ({ ok: false, error: 'unavailable' }));
    const refused = await down('?game=poe1');
    expect(refused.statusCode).toBe(503);
    expect(parseJson(refused.body, ApiErrorSchema, 'refusal')).toMatchObject({
      ok: true,
      value: { message: 'PoE1 store unavailable' },
    });
    expect((await down()).body).toBe(POE2_EMPTY);
    // A registration that hands no PoE1 source refuses the game the same way.
    const none = await appOver(undefined);
    expect((await none('?game=poe1')).statusCode).toBe(503);
  });

  it('no PoE1 league reads no-league, no pass no-pass, and a pass with no divine rate or an unreadable body unreadable', async () => {
    const stateOf = async (world: Awaited<ReturnType<typeof over>>) =>
      answerOf(await world.get('?game=poe1')).state;
    expect(await stateOf(await over(bodyOf(), null))).toBe('no-league');
    expect(await stateOf(await over(null))).toBe('no-pass');
    expect(await stateOf(await over(bodyOf().replace('Divine Orb', 'Other')))).toBe('unreadable');
    expect(await stateOf(await over('not json'))).toBe('unreadable');
  });

  it("a 3.30 pass lists the Viscera block's lines with their variants and the Thread block, and the Scarab and Vial blocks poe.ninja serves empty are no category and no failure", async () => {
    // Lines and block types as poe.ninja's Covens dense overview served them on 09.12.2026, trimmed.
    const body = JSON.stringify({
      itemOverviews: [
        { type: 'Currency', lines: [{ name: 'Divine Orb', chaos: 200 }] },
        { type: 'Scarab', lines: [] },
        { type: 'Vial', lines: [] },
        {
          type: 'Viscera',
          lines: [
            { name: "Coven Queen's Crown", variant: '#% more Maximum Life', chaos: 5460 },
            { name: "Greater Brute's Arm", variant: '#% increased Strength', chaos: 1489 },
          ],
        },
        { type: 'Thread', lines: [{ name: 'Abyss Thread', chaos: 12 }] },
      ],
    });
    const { get } = await over(body);
    const ready = answerOf(await get('?game=poe1'));
    expect([ready.state, ready.categories.map((c) => [c.category, c.lines])]).toEqual([
      'ready',
      [
        ['Currency', 1],
        ['Viscera', 2],
        ['Thread', 1],
      ],
    ]);
    expect(
      answerOf(await get('?game=poe1&category=Viscera')).rows.map((r) => [r.name, r.variant]),
    ).toEqual([
      ["Coven Queen's Crown", '#% more Maximum Life'],
      ["Greater Brute's Arm", '#% increased Strength'],
    ]);
  });

  it('a newer pass replaces the held index', async () => {
    const { get, put } = await over(bodyOf());
    expect(answerOf(await get('?game=poe1')).divineChaos).toBe(200);
    put(bodyOf().replace('"chaos":200', '"chaos":250'));
    expect(answerOf(await get('?game=poe1')).divineChaos).toBe(250);
  });

  it('a graph longer than 200 points keeps its last 200', async () => {
    const graph = Array.from({ length: 205 }, (_, i) => i);
    const { get } = await over(bodyOf().replace('[0,1,2]', JSON.stringify(graph)));
    const divine = answerOf(await get('?game=poe1&q=divine')).rows[0];
    expect([divine?.series.length, divine?.series[0], divine?.last7Pct]).toEqual([200, 5, 204]);
  });
});
