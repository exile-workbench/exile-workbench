// @layer unit. S22 R4, AC4: a PoE1 search or exchange that is not instant buyout is refused not-securable before any grant, never rewritten.
import { describe, expect, it } from 'vitest';
import { always, clickCall, gameHarness, tapeAnswer } from './games.testing.ts';
import type { ClientResult } from './types.ts';

const LEAGUE = 'Mercenaries';
const searchBody = (status: string | null): string =>
  status === null
    ? '{"query":{"type":"Opal Ring"},"sort":{"price":"asc"}}'
    : `{"query":{"status":{"option":"${status}"},"type":"Opal Ring"},"sort":{"price":"asc"}}`;
const EXCHANGE_ONLINE =
  '{"engine":"new","query":{"status":{"option":"online"},"have":["chaos"],"want":["divine"]},"sort":{"have":"asc"}}';

/** The refusal reason, or the error kind, or ok. */
const reasonOf = (result: ClientResult<unknown>): string => {
  if (result.ok) {
    return 'ok';
  }
  return result.error.kind === 'refused' ? result.error.reason : result.error.kind;
};

describe('poe1 securable', () => {
  it('a search with status online, available, any or none and an exchange with online answer not-securable with no grant and no archive line, the body text byte-equal to the input', async () => {
    const h = gameHarness(
      'poe1',
      always(tapeAnswer('packages/contracts/fixtures/trade/poe1-search.json')),
    );
    const bodies = ['online', 'available', 'any', null].map(searchBody);

    const searches = await Promise.all(
      bodies.map(async (body) => h.client.search({ ...clickCall(), league: LEAGUE, body })),
    );
    const exchange = await h.client.exchange({
      ...clickCall(),
      league: LEAGUE,
      body: EXCHANGE_ONLINE,
    });

    expect([...searches, exchange].map(reasonOf)).toEqual([
      'not-securable',
      'not-securable',
      'not-securable',
      'not-securable',
      'not-securable',
    ]);
    expect(h.bank.requests).toEqual([]);
    expect(h.transport.calls).toEqual([]);
    expect(h.archive.attempts).toEqual([]);

    // The securable body is sent as given, byte for byte, on the PoE1 path.
    const securable = searchBody('securable');
    const sent = await h.client.search({ ...clickCall(), league: LEAGUE, body: securable });
    expect(sent.ok).toBe(true);
    expect(h.transport.calls).toEqual([
      { method: 'POST', path: '/api/trade/search/Mercenaries', body: securable },
    ]);
  });
});
