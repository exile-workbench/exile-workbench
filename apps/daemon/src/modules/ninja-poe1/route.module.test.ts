// @layer module. S23 R30, AC25: GET /ninja/poe1/dense through createServer's guards and inject: the stored pass's bytes for
// the PoE1 league, 404 with none, 400 for Standard, and the fake poe.ninja sees no request from the route.
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { registerDenseRoute } from './route.ts';
import { denseOf, leagueOf, ok, rig } from './ninja-poe1.testkit.ts';

const DENSE = denseOf();
const LEAGUE = leagueOf();

const PORT = 17863;
const TOKEN = 'd4'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const url = (league: string): string => `/ninja/poe1/dense?league=${encodeURIComponent(league)}`;

describe('GET /ninja/poe1/dense', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  it('the stored pass bytes for Mercenaries, 404 with none, 400 for Standard, and the fake poe.ninja sees no request from the route', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe1' });
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerDenseRoute(app, { league: () => LEAGUE, asked: r.asked });
    await app.ready();

    const none = await app.inject({ method: 'GET', url: url(LEAGUE), headers: AUTH });
    expect([none.statusCode, none.json<{ code: string }>().code]).toEqual([404, 'not_found']);

    await r.run(0);
    const sentByJob = r.sent.length;
    const stored = await app.inject({ method: 'GET', url: url(LEAGUE), headers: AUTH });
    expect(stored.statusCode).toBe(200);
    expect(stored.headers['content-type']).toContain('application/json');
    expect(stored.body).toBe(DENSE);

    const standard = await app.inject({ method: 'GET', url: url('Standard'), headers: AUTH });
    expect([standard.statusCode, standard.json<{ code: string }>().code]).toEqual([
      400,
      'bad_request',
    ]);
    expect(r.sent).toHaveLength(sentByJob);
  });

  it('a read with no stored pass answers 404 and marks the pass wanted: the next tick with PoE1 closed sends one dense request', async () => {
    const r = rig({ answers: [ok(DENSE)], game: 'poe2' });
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerDenseRoute(app, { league: () => LEAGUE, asked: r.asked });
    await app.ready();

    const none = await app.inject({ method: 'GET', url: url(LEAGUE), headers: AUTH });
    expect(none.statusCode).toBe(404);
    expect(r.sent).toHaveLength(0);
    expect(await r.run(60_000)).toBe('changed');
    expect(r.sent).toHaveLength(1);
  });
});
