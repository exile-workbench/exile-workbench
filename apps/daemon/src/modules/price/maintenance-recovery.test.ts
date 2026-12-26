// @layer module. The publisher's maintenance window (seen live: 502, then 403, then 502) through the paid price
// ask: each refusal is the text the panel draws (PriceBlock draws `error` as sent), neither is cached or held, and the
// first ask after the site answers 200 again runs on one search with no restart. Real GameData input, the real run and trade
// client over a counting fake GGG.
import { readFixture } from '@exile-workbench/config/testing';
import type { TransportResponse } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it } from 'vitest';
import { statusOf } from './ask-testing.ts';
import { BELT_FIXTURE, beltInput, rigOf } from './cancel-testing.ts';

const answerOf = (status: number, body: string): TransportResponse => ({
  status,
  headers: body === '' ? {} : { 'content-type': 'application/json' },
  body: new TextEncoder().encode(body),
});

/** The site's three states: an empty 502, GGG's JSON error under 403 (no maintenance body is recorded), and up. */
const SITE = {
  'down-502': answerOf(502, ''),
  'down-403': answerOf(403, '{"error":{"code":8,"message":"Forbidden"}}'),
  up: answerOf(200, '{"id":"q1","result":[],"total":0}'),
} as const;

describe('maintenance recovery of the paid ask', () => {
  let built: Awaited<ReturnType<typeof beltInput>> | null = null;

  beforeAll(async () => {
    built = await beltInput(readFixture(BELT_FIXTURE));
  }, 120_000);

  it('502 answers 502 upstream "the call failed (http): HTTP 502", 403 answers 503 session-refused "trade2 answered 403: Forbidden", 502 again the same, each on one search; the first ask once the site is up runs fresh, answers ok and sends what an ask that never saw the outage sends', async () => {
    if (built === null) {
      throw new Error('no input');
    }
    const belt = { unit: 'exalted', refresh: false, ...built } as const;
    const priced = async (on: ReturnType<typeof rigOf>) =>
      on.paid({ ...belt, gone: new AbortController().signal });
    const site: { mode: keyof typeof SITE } = { mode: 'down-502' };
    const rig = rigOf({ answer: () => SITE[site.mode] });
    rig.bank.open();
    const ask = async (mode: keyof typeof SITE) => {
      site.mode = mode;
      const before = rig.ggg.calls.length;
      const answered = await priced(rig);
      return { answer: statusOf(answered), sent: rig.ggg.calls.length - before };
    };

    const down = [await ask('down-502'), await ask('down-403'), await ask('down-502')];
    expect(down).toMatchObject([
      {
        answer: {
          status: 502,
          body: { reason: 'upstream', error: 'the call failed (http): HTTP 502' },
        },
        sent: 1,
      },
      {
        answer: {
          status: 503,
          body: { reason: 'session-refused', error: 'trade2 answered 403: Forbidden' },
        },
        sent: 1,
      },
      { answer: { status: 502, body: { reason: 'upstream' } }, sent: 1 },
    ]);

    // The same ask on a rig that never saw the outage: the walk's own searches, the bar the first ask after it meets.
    const fresh = rigOf({ answer: () => SITE.up });
    fresh.bank.open();
    expect((await priced(fresh)).ok).toBe(true);
    const back = await ask('up');
    expect(back).toEqual({ answer: { status: 200 }, sent: fresh.ggg.calls.length });
    expect(rig.store.rows.map((row) => row.kind)).toEqual(['refused', 'refused', 'refused', 'run']);
    expect(rig.slept).toEqual([]);
  });
});
