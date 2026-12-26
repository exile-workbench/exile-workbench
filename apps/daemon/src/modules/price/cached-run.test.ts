// @layer unit. S37 AC13 (review W3): a cached run on fallback rates is a miss once its source is past that source's servable
// window, so a day-one fallback price is not served for 48 h after poe.ninja is back; poe.ninja's runs stay hits.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type PriceRun,
  type RatesFrom,
} from '@exile-workbench/contracts';
import { DIGEST_SERVABLE_MS } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';
import { cachedRunOf, offItsPass, THIN_CACHE_WINDOW_MS } from './cached-run.ts';

const DOWNLOADED = 1_796_828_400_000;

const ringRun = (): PriceRun => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

const storedWith = (ratesFrom: RatesFrom) => ({
  answer: JSON.stringify({ ...ringRun(), ratesFrom }),
  answerV: PRICE_RUN_VERSION,
  ts: DOWNLOADED,
});

describe('cachedRunOf (S6 R14, S37 review W3)', () => {
  it('misses a digest-priced run 4 h past its hour and hits it before', () => {
    const stored = storedWith({
      source: 'cx-digest',
      downloadedMs: DOWNLOADED,
      bodySha256: 'a'.repeat(64),
    });
    expect(cachedRunOf(stored, DOWNLOADED + DIGEST_SERVABLE_MS - 1).kind).toBe('hit');
    expect(cachedRunOf(stored, DOWNLOADED + DIGEST_SERVABLE_MS).kind).toBe('miss');
  });

  // A thin market fills within hours on a league's first day.
  const archived = {
    source: 'archived',
    downloadedMs: DOWNLOADED,
    bodySha256: 'a'.repeat(64),
    overviewId: 1,
  } as const;
  const thinStored = () => ({
    answer: JSON.stringify({
      ...ringRun(),
      ratesFrom: archived,
      status: 'insufficient_data',
      price: null,
      divine: null,
      basis: null,
      band: null,
      warnings: ['2 identical listings: no headline'],
    }),
    answerV: PRICE_RUN_VERSION,
    ts: DOWNLOADED,
  });

  it('misses an insufficient_data run 15 min after it was stored and hits it before; an ok run stays a hit', () => {
    const thin = thinStored();
    expect(cachedRunOf(thin, DOWNLOADED + THIN_CACHE_WINDOW_MS - 1).kind).toBe('hit');
    expect(cachedRunOf(thin, DOWNLOADED + THIN_CACHE_WINDOW_MS).kind).toBe('miss');
    const ok = { ...storedWith(archived), ts: DOWNLOADED };
    expect(cachedRunOf(ok, DOWNLOADED + 40 * THIN_CACHE_WINDOW_MS).kind).toBe('hit');
    expect(THIN_CACHE_WINDOW_MS).toBe(900_000);
  });

  // The thin window and S16 A16's league epoch compose: either one makes a miss.
  it('a thin run inside its 15 min but recorded before the league epoch is a miss; at or after the epoch it hits', () => {
    const thin = thinStored();
    const inside = DOWNLOADED + THIN_CACHE_WINDOW_MS - 1;
    expect(cachedRunOf(thin, inside, DOWNLOADED + 1).kind).toBe('miss');
    expect(cachedRunOf(thin, inside, DOWNLOADED).kind).toBe('hit');
    expect(cachedRunOf(thin, DOWNLOADED + THIN_CACHE_WINDOW_MS, DOWNLOADED).kind).toBe('miss');
  });

  it('keeps a poe.ninja-priced run a hit however old its pass, and misses none or another version', () => {
    const stored = storedWith({
      source: 'archived',
      downloadedMs: DOWNLOADED,
      bodySha256: 'a'.repeat(64),
      overviewId: 1,
    });
    expect(cachedRunOf(stored, DOWNLOADED + 40 * DIGEST_SERVABLE_MS).kind).toBe('hit');
    expect(cachedRunOf(null, DOWNLOADED).kind).toBe('miss');
    expect(cachedRunOf({ ...stored, answerV: PRICE_RUN_VERSION + 1 }, DOWNLOADED).kind).toBe(
      'miss',
    );
    expect(cachedRunOf({ ...stored, answer: '{}' }, DOWNLOADED).kind).toBe('unreadable');
  });

  it('S5 R14 (14.12.2026): an exchange run is off its pass once another pass or none is held; a band run never is, and reads no pass', () => {
    const ratesFrom = { ...archived, overviewId: 7 };
    const exchange = { basis: 'exchange', ratesFrom } as const;
    expect(offItsPass(exchange, () => ({ ...ratesFrom }))).toBe(false);
    expect(offItsPass(exchange, () => ({ ...ratesFrom, downloadedMs: DOWNLOADED + 1 }))).toBe(true);
    expect(offItsPass(exchange, () => ({ ...ratesFrom, bodySha256: 'b'.repeat(64) }))).toBe(true);
    expect(offItsPass(exchange, () => undefined)).toBe(true);
    for (const basis of ['band', 'anchor', null] as const) {
      const unread = (): never => {
        throw new Error('the pass is read for an exchange answer only');
      };
      expect(offItsPass({ basis, ratesFrom }, unread)).toBe(false);
    }
  });

  it('S16 A16: misses a run recorded before the league epoch, hits one at or after it', () => {
    const stored = storedWith({
      source: 'archived',
      downloadedMs: DOWNLOADED,
      bodySha256: 'a'.repeat(64),
      overviewId: 1,
    });
    expect(cachedRunOf(stored, DOWNLOADED, DOWNLOADED + 1).kind).toBe('miss');
    expect(cachedRunOf(stored, DOWNLOADED, Infinity).kind).toBe('miss');
    expect(cachedRunOf(stored, DOWNLOADED, DOWNLOADED).kind).toBe('hit');
    expect(cachedRunOf(stored, DOWNLOADED, 0).kind).toBe('hit');
  });
});
