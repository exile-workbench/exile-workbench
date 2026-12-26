// The contracts' page-price-item-poe2.json, read where contracts keeps it (never copied again).
import { z } from 'zod';
import { looseSchema, type Loose } from './parts.ts';
import { loadFixture } from './read.ts';

const PAGE_PRICE_FILE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

type PagePriceFile = {
  readonly shape: Readonly<Record<string, boolean>>;
  readonly cases: Readonly<
    Record<string, { readonly request: Loose; readonly status: number; readonly response: Loose }>
  >;
};

export const PagePriceFileSchema: z.ZodType<PagePriceFile> = z.looseObject({
  shape: z.record(z.string(), z.boolean()),
  cases: z.record(
    z.string(),
    z.looseObject({
      request: looseSchema,
      status: z.number(),
      response: z.record(z.string(), z.unknown()),
    }),
  ),
});

export const loadPagePrice = (): PagePriceFile =>
  loadFixture(PAGE_PRICE_FILE, PagePriceFileSchema, 'PagePriceFile');
