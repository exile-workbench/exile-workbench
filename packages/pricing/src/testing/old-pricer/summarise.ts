// summarise.json: the old summarise() answers per archived and synthetic case (AC17, AC28).
import { z } from 'zod';
import { bandSchema, modeSchema, type Band, type Mode } from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type SummaryExpected = {
  readonly status: string;
  readonly band: Band | null;
  readonly mode: Mode | null;
  readonly medianChaos: number;
  readonly priceFixing: boolean;
  readonly outliersRemoved: number;
  readonly comparables: number;
  readonly freshCount: number;
  readonly stale: boolean;
  readonly keptIds: readonly string[];
  readonly keptChaos: readonly number[];
  readonly rejectedIds: readonly string[];
};

type SummariseFile = {
  readonly generator: string;
  readonly source: string;
  readonly minComparables: number;
  readonly archived: readonly { readonly name: string; readonly expected: SummaryExpected }[];
  readonly synthetic: readonly { readonly name: string; readonly expected: SummaryExpected }[];
};

const summaryExpectedSchema = z.looseObject({
  status: z.string(),
  band: bandSchema.nullable(),
  mode: modeSchema.nullable(),
  medianChaos: z.number(),
  priceFixing: z.boolean(),
  outliersRemoved: z.number(),
  comparables: z.number(),
  freshCount: z.number(),
  stale: z.boolean(),
  keptIds: z.array(z.string()),
  keptChaos: z.array(z.number()),
  rejectedIds: z.array(z.string()),
});

export const SummariseFileSchema: z.ZodType<SummariseFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  minComparables: z.number(),
  archived: z.array(z.looseObject({ name: z.string(), expected: summaryExpectedSchema })),
  synthetic: z.array(z.looseObject({ name: z.string(), expected: summaryExpectedSchema })),
});

export const loadSummarise = (): SummariseFile =>
  loadFixture(oldPricerPath('summarise.json'), SummariseFileSchema, 'SummariseFile');
