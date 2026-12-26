// d35/*.json: the PoE2 tracer pages and the old door's answer the tests compare against.
import { z } from 'zod';
import { looseSchema, tradeListingSchema, type Loose, type TradeListing } from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type D35RingPage = {
  readonly ts: number;
  readonly request: Loose;
  readonly search: {
    readonly status: number;
    readonly body: {
      readonly id: string;
      readonly result: readonly string[];
      readonly total: number;
    };
  };
  readonly fetch: {
    readonly status: number;
    readonly body: { readonly result: readonly TradeListing[] };
  };
};

type D35Door = {
  readonly ts: number;
  readonly status: number;
  readonly body: {
    readonly status: string;
    readonly comparables: number;
    readonly rates: { readonly divine: number; readonly exalted: number };
  };
};

/** A PoE2 tracer page (d35): the search answer and the 10 fetched asks the test summarises at `ts`. */
export const D35RingPageSchema: z.ZodType<D35RingPage> = z.looseObject({
  ts: z.number(),
  request: looseSchema,
  search: z.looseObject({
    status: z.number(),
    body: z.looseObject({ id: z.string(), result: z.array(z.string()), total: z.number() }),
  }),
  fetch: z.looseObject({
    status: z.number(),
    body: z.looseObject({ result: z.array(tradeListingSchema) }),
  }),
});

/** The old PoE2 door's answer for the same item: the test takes its rates. */
export const D35DoorSchema: z.ZodType<D35Door> = z.looseObject({
  ts: z.number(),
  status: z.number(),
  body: z.looseObject({
    status: z.string(),
    comparables: z.number(),
    rates: z.looseObject({ divine: z.number(), exalted: z.number() }),
  }),
});

export const loadD35 = (): {
  readonly r0: D35RingPage;
  readonly door: D35Door;
  readonly r0True: D35RingPage;
} => ({
  r0: loadFixture(oldPricerPath('d35/r0.json'), D35RingPageSchema, 'D35RingPage'),
  door: loadFixture(oldPricerPath('d35/door.json'), D35DoorSchema, 'D35Door'),
  r0True: loadFixture(oldPricerPath('d35/r0-true.json'), D35RingPageSchema, 'D35RingPage'),
});
