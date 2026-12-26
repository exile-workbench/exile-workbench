// @layer unit. S34 R16, AC16: the fixture's fetched entries render as its answer's listing rows.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJsonText,
  RatesSchema,
  Trade2ListingSchema,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { listingRow } from './listing-row.ts';

const FIXTURE = 'packages/contracts/fixtures/agent/agent-trade-search.json';

const Case = z.object({
  upstream: z.object({ fetch: z.object({ result: z.array(z.unknown()) }) }),
  poe2Upstream: z.object({ fetch: z.object({ result: z.array(z.unknown()) }) }),
  ratesLookup: z.object({ divine: z.number() }),
  response: z.object({ listings: z.array(z.unknown()) }),
  poe2Response: z.object({ listings: z.array(z.unknown()) }),
  sparse: z.object({ upstream: z.unknown(), listing: z.unknown() }),
});

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.value;
};

const fixture = Case.parse(jsonOf(readFixture(FIXTURE)));
const entries = (raw: readonly unknown[]): Trade2Listing[] =>
  raw.map((entry) => Trade2ListingSchema.parse(entry));

describe('listing row', () => {
  it('the fixture response and poe2Response listings render equal, divine null with no rate', () => {
    const rates = RatesSchema.parse({ divine: fixture.ratesLookup.divine });
    expect(entries(fixture.upstream.fetch.result).map((e) => listingRow(e, rates))).toEqual(
      fixture.response.listings,
    );
    const poe2 = entries(fixture.poe2Upstream.fetch.result)
      .slice(0, fixture.poe2Response.listings.length)
      .map((e) => listingRow(e, rates));
    expect(poe2).toEqual(fixture.poe2Response.listings);
    expect(poe2[1]?.divine).toBeNull();
    expect(listingRow(Trade2ListingSchema.parse(fixture.sparse.upstream), rates)).toEqual(
      fixture.sparse.listing,
    );
  });

  it('with no rates only a divine price has a divine value', () => {
    const [first, second] = entries(fixture.upstream.fetch.result);
    expect(first === undefined ? null : listingRow(first, null).divine).toBeNull();
    expect(second === undefined ? null : listingRow(second, null).divine).toBe(1.5);
  });
});
