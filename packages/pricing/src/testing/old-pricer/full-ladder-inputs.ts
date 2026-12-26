// full-ladder-inputs.json: the shared listings and account the full-ladder cases fetch from.
import { z } from 'zod';
import { tradeListingSchema, type TradeListing } from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type FullLadderInputsFile = {
  readonly generator: string;
  readonly source: string;
  readonly accountName: string;
  readonly listings: Readonly<Record<string, TradeListing>>;
};

export const FullLadderInputsFileSchema: z.ZodType<FullLadderInputsFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  accountName: z.string(),
  listings: z.record(z.string(), tradeListingSchema),
});

export const loadFullLadderInputs = (): FullLadderInputsFile =>
  loadFixture(
    oldPricerPath('full-ladder-inputs.json'),
    FullLadderInputsFileSchema,
    'FullLadderInputsFile',
  );
