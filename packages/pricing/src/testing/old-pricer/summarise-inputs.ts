// summarise-inputs.json: the listings, rates and clock each summarise.json case was computed from.
import { z } from 'zod';
import { loadFixture, oldPricerPath } from './read.ts';

type SummariseInput = {
  readonly name: string;
  readonly listings: readonly {
    readonly id: string;
    readonly priceAmount: number;
    readonly priceCurrency: string;
    readonly indexed: string;
  }[];
};

type SummariseInputsFile = {
  readonly generator: string;
  readonly source: string;
  readonly rates: Readonly<Record<string, number>>;
  readonly nowMs: number;
  readonly archived: readonly SummariseInput[];
  readonly synthetic: readonly SummariseInput[];
};

const summariseInputSchema = z.looseObject({
  name: z.string(),
  listings: z.array(
    z.looseObject({
      id: z.string(),
      priceAmount: z.number(),
      priceCurrency: z.string(),
      indexed: z.string(),
    }),
  ),
});

export const SummariseInputsFileSchema: z.ZodType<SummariseInputsFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  rates: z.record(z.string(), z.number()),
  nowMs: z.number(),
  archived: z.array(summariseInputSchema),
  synthetic: z.array(summariseInputSchema),
});

export const loadSummariseInputs = (): SummariseInputsFile =>
  loadFixture(
    oldPricerPath('summarise-inputs.json'),
    SummariseInputsFileSchema,
    'SummariseInputsFile',
  );
