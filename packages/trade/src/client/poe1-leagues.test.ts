// @layer module. S22 R5, AC5: PoE1's leagues list, one request per 3600000 ms on the monotonic clock, one shared in-flight read, GGG's order kept, every read archived.
import { describe, expect, it } from 'vitest';
import { clickCall, gameHarness, tapeAnswer } from './games.testing.ts';

const LEAGUES_TAPE = 'packages/contracts/fixtures/trade/poe1-leagues.json';
const FIXTURE_ORDER = [
  'Mercenaries',
  'Hardcore Mercenaries',
  'SSF Mercenaries',
  'Standard',
  'Hardcore',
  'Mercenaries Event',
] as const;

describe('poe1 leagues', () => {
  it('three calls within 3599999 ms with two concurrent and one at 3600000 ms send two requests, keep the fixture order and archive both', async () => {
    const h = gameHarness('poe1', async () =>
      Promise.resolve({ ok: true, value: tapeAnswer(LEAGUES_TAPE) }),
    );
    const idsOf = (result: Awaited<ReturnType<typeof h.client.leagues>>): readonly string[] =>
      result.ok ? result.value.answer.map((league) => league.id) : [];

    const [first, second] = await Promise.all([
      h.client.leagues(clickCall()),
      h.client.leagues(clickCall()),
    ]);
    await h.clock.advanceSettled(3_599_999);
    const third = await h.client.leagues(clickCall());
    await h.clock.advanceSettled(1);
    const fourth = await h.client.leagues(clickCall());

    expect(h.transport.calls).toEqual([
      { method: 'GET', path: '/api/leagues?type=main&realm=pc', body: null },
      { method: 'GET', path: '/api/leagues?type=main&realm=pc', body: null },
    ]);
    expect([first, second, third, fourth].map(idsOf)).toEqual([
      FIXTURE_ORDER,
      FIXTURE_ORDER,
      FIXTURE_ORDER,
      FIXTURE_ORDER,
    ]);
    expect(third.ok ? third.value.ageMs : null).toBe(3_599_999);
    expect(h.bank.requests.map((r) => r.family)).toEqual(['trade-data', 'trade-data']);
    expect(h.archive.records.map((r) => [r.game, r.kind, r.url])).toEqual([
      ['poe1', 'leagues', '/api/leagues?type=main&realm=pc'],
      ['poe1', 'leagues', '/api/leagues?type=main&realm=pc'],
    ]);
  });
});
