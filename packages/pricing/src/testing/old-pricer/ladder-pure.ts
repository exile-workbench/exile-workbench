// ladder-pure.json: the old ladder's pure helpers by section (softenMin, listingAge, modVector, ownListings, currency, exactSuggest and the loose rest).
import { z } from 'zod';
import {
  bandSchema,
  looseSchema,
  tradeListingSchema,
  type Band,
  type Loose,
  type TradeListing,
} from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type LadderSection =
  | {
      readonly section: 'softenMin';
      readonly constants: {
        readonly factor: number;
        readonly stepsEmpty: readonly number[];
        readonly stepsThin: readonly number[];
        readonly stepsIdentity: readonly number[];
      };
      readonly cases: readonly {
        readonly name: string;
        readonly min: number;
        readonly dp: boolean;
        readonly step: number;
        readonly expected: number | null;
      }[];
    }
  | {
      readonly section: 'listingAge';
      readonly constants: { readonly freshMaxDays: number };
      readonly cases: readonly {
        readonly name: string;
        readonly indexed: string;
        readonly nowMs: number;
        readonly expected: number | string;
      }[];
    }
  | {
      readonly section: 'modVector';
      readonly cases: readonly {
        readonly name: string;
        readonly itemText: string;
        readonly league: string;
        readonly statSet: string;
        readonly expected: readonly { readonly id: string; readonly text: string }[];
      }[];
    }
  | {
      readonly section: 'ownListings';
      readonly cases: readonly {
        readonly name: string;
        readonly total: number;
        readonly mine: number;
        readonly message: string;
        readonly emptied: boolean;
      }[];
    }
  | {
      readonly section: 'currency';
      readonly table: Readonly<Record<string, number>>;
      readonly lookups: readonly { readonly currency: string; readonly expected: number | null }[];
      readonly asks: readonly {
        readonly name: string;
        readonly amount: number;
        readonly currency: string;
        readonly expected: number | null;
      }[];
    }
  | {
      readonly section: 'exactSuggest';
      readonly constants: {
        readonly pageSize: number;
        readonly searches: number;
        readonly account: string;
        readonly nowMs: number;
        readonly rates: Readonly<Record<string, number>>;
      };
      readonly cases: readonly {
        readonly name: string;
        readonly total: number;
        readonly page: readonly TradeListing[];
        readonly searches: number;
        readonly fetched: readonly (readonly string[])[];
        readonly error: string | null;
        readonly result: {
          readonly status: string;
          readonly band: Band | null;
          readonly comparables: number;
          readonly stale: boolean;
        } | null;
      }[];
    }
  | {
      readonly section: 'resume' | 'typeScope' | 'countOracle' | 'stepLabel' | 'dropOrder';
      readonly cases?: readonly Loose[] | undefined;
    };

type LadderPureFile = {
  readonly generator: string;
  readonly source: string;
  readonly sections: readonly LadderSection[];
};

const ladderSectionSchema = z.discriminatedUnion('section', [
  z.looseObject({
    section: z.literal('softenMin'),
    constants: z.looseObject({
      factor: z.number(),
      stepsEmpty: z.array(z.number()),
      stepsThin: z.array(z.number()),
      stepsIdentity: z.array(z.number()),
    }),
    cases: z.array(
      z.looseObject({
        name: z.string(),
        min: z.number(),
        dp: z.boolean(),
        step: z.number(),
        expected: z.number().nullable(),
      }),
    ),
  }),
  z.looseObject({
    section: z.literal('listingAge'),
    constants: z.looseObject({ freshMaxDays: z.number() }),
    cases: z.array(
      z.looseObject({
        name: z.string(),
        indexed: z.string(),
        nowMs: z.number(),
        expected: z.union([z.number(), z.string()]),
      }),
    ),
  }),
  z.looseObject({
    section: z.literal('modVector'),
    cases: z.array(
      z.looseObject({
        name: z.string(),
        itemText: z.string(),
        league: z.string(),
        statSet: z.string(),
        expected: z.array(z.looseObject({ id: z.string(), text: z.string() })),
      }),
    ),
  }),
  z.looseObject({
    section: z.literal('ownListings'),
    cases: z.array(
      z.looseObject({
        name: z.string(),
        total: z.number(),
        mine: z.number(),
        message: z.string(),
        emptied: z.boolean(),
      }),
    ),
  }),
  z.looseObject({
    section: z.literal('currency'),
    table: z.record(z.string(), z.number()),
    lookups: z.array(z.looseObject({ currency: z.string(), expected: z.number().nullable() })),
    asks: z.array(
      z.looseObject({
        name: z.string(),
        amount: z.number(),
        currency: z.string(),
        expected: z.number().nullable(),
      }),
    ),
  }),
  z.looseObject({
    section: z.literal('exactSuggest'),
    constants: z.looseObject({
      pageSize: z.number(),
      searches: z.number(),
      account: z.string(),
      nowMs: z.number(),
      rates: z.record(z.string(), z.number()),
    }),
    cases: z.array(
      z.looseObject({
        name: z.string(),
        total: z.number(),
        page: z.array(tradeListingSchema),
        searches: z.number(),
        fetched: z.array(z.array(z.string())),
        error: z.string().nullable(),
        result: z
          .looseObject({
            status: z.string(),
            band: bandSchema.nullable(),
            comparables: z.number(),
            stale: z.boolean(),
          })
          .nullable(),
      }),
    ),
  }),
  z.looseObject({
    section: z.enum(['resume', 'typeScope', 'countOracle', 'stepLabel', 'dropOrder']),
    cases: z.array(looseSchema).optional(),
  }),
]);

export const LadderPureFileSchema: z.ZodType<LadderPureFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  sections: z.array(ladderSectionSchema),
});

export const loadLadderPure = (): LadderPureFile =>
  loadFixture(oldPricerPath('ladder-pure.json'), LadderPureFileSchema, 'LadderPureFile');
