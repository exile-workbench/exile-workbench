// @layer module. S31 R9, D-S31P-6: a ready PoE2 answer still holds both rates, the promise the schema no longer makes alone.
import { EconomyAnswerSchema, LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { NinjaPriceTableSchema } from '@exile-workbench/contracts';
import type { NinjaPassRow } from '@exile-workbench/store';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerEconomyRoute } from './routes-hub-economy.ts';

const PORT = 17865;
const TOKEN = 'e7'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const T0 = 1_800_000_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

const row = (): NinjaPassRow => ({
  id: 1,
  league: 'Standard',
  ts: T0,
  first_download_ms: T0,
  currency_sha256: SHA,
  divine_chaos: 100,
  exalted_per_divine: 400,
  types: '["Currency"]',
  missing: '[]',
  parts: '{}',
  prices_v: 2,
  payload: '',
  prices: JSON.stringify(
    NinjaPriceTableSchema.parse({
      v: 2,
      divineChaos: 100,
      exaltedPerDivine: 400,
      exaltedChaos: 0.25,
      byTradeId: { chaos: 1, divine: 100, exalted: 0.25 },
      lines: { 'Chaos Orb': { type: 'Currency', divines: 0.01, chaos: 1, thin: false } },
      readTypes: ['Currency'],
      currencySha256: SHA,
      uniques: {},
    }),
  ),
});

describe('economy rates', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  /** The route over the one stored row, with the given league epoch (S16 A16). */
  const appWith = async (epoch: number | null): Promise<FastifyInstance> => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerEconomyRoute(app, {
      newest: () => ({ ok: true, value: [row()] }),
      league: () => LeagueIdSchema.parse('Standard'),
      yieldTurn: async () => Promise.resolve(),
      notBeforeMs: () => epoch,
      linesVary: () => false,
    });
    return app;
  };

  it('a ready PoE2 answer, game absent and game=poe2, holds divineChaos and exaltedChaos as positive numbers', async () => {
    const app = await appWith(null);
    const bodies: string[] = [];
    for (const query of ['', '?game=poe2']) {
      const res = await app.inject({
        method: 'GET',
        url: `/hub/data/economy/lines${query}`,
        headers: AUTH,
      });
      const answer = parseJson(res.body, EconomyAnswerSchema, 'reply');
      expect(answer).toMatchObject({
        ok: true,
        value: { state: 'ready', divineChaos: 100, exaltedChaos: 0.25 },
      });
      bodies.push(res.body);
    }
    expect(bodies[1]).toBe(bodies[0]);
  });

  // S16 A16, review W2: the rates shown as the league's now never come from a pass downloaded before the league epoch.
  it('A16: a newest pass from before the league epoch shows no current rates (no-pass); one at the epoch is ready', async () => {
    const states: unknown[] = [];
    for (const [i, epoch] of [T0 + 1, T0, null].entries()) {
      const app = await appWith(epoch);
      const res = await app.inject({
        method: 'GET',
        url: '/hub/data/economy/lines',
        headers: AUTH,
      });
      const answer = parseJson(res.body, EconomyAnswerSchema, 'reply');
      states.push(answer.ok ? [i, answer.value.state, answer.value.divineChaos] : answer.error);
    }
    expect(states).toEqual([
      [0, 'no-pass', null],
      [1, 'ready', 100],
      [2, 'ready', 100],
    ]);
  });
});
