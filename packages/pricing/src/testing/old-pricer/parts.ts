// Shapes several old-pricer fixtures share: a price band, a mode, a loose object and a trade fetch result entry.
import { z } from 'zod';

export type Band = { readonly low: number; readonly high: number };
export type Mode = {
  readonly amount: number;
  readonly currency: string;
  readonly count: number;
  readonly chaos: number;
};
export type Loose = Readonly<Record<string, unknown>>;

/** A trade fetch result entry: `listing.price` and `listing.indexed` feed `summarise`. */
export type TradeListing = {
  readonly id: string;
  readonly listing: {
    readonly indexed: string;
    readonly price: { readonly amount: number; readonly currency: string };
    readonly account: { readonly name: string };
  };
  readonly item: Loose;
};

export const bandSchema: z.ZodType<Band> = z.looseObject({ low: z.number(), high: z.number() });

export const modeSchema: z.ZodType<Mode> = z.looseObject({
  amount: z.number(),
  currency: z.string(),
  count: z.number(),
  chaos: z.number(),
});

export const looseSchema: z.ZodType<Loose> = z.looseObject({});

export const tradeListingSchema: z.ZodType<TradeListing> = z.looseObject({
  id: z.string(),
  listing: z.looseObject({
    indexed: z.string(),
    price: z.looseObject({ amount: z.number(), currency: z.string() }),
    account: z.looseObject({ name: z.string() }),
  }),
  item: looseSchema,
});
