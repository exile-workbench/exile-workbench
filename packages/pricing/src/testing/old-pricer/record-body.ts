// record-body.json: stored price-check rows and the record body the old pricer rebuilt from each (AC46, AC47).
import { z } from 'zod';
import { looseSchema, type Loose } from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type RecordBodyFile = {
  readonly generator: string;
  readonly source: string;
  readonly cases: readonly {
    readonly name: string;
    readonly row: {
      readonly itemText: string | null;
      readonly modVector: string | null;
      readonly queryBody: string;
      readonly populationSwap: Loose | null;
      readonly droppedMods?: readonly string[] | undefined;
      readonly loweredMins?: boolean | undefined;
      readonly unimposed?: readonly string[] | undefined;
      readonly soften?: Loose | undefined;
    };
    readonly league: string;
    readonly searchTotal: number;
    readonly divineChaos: number | null;
    readonly nowMs: number;
    readonly expected: {
      readonly modVector: readonly { readonly id: string }[];
      readonly queryBody: Loose;
      readonly populationSwap: Loose | null;
      readonly droppedMods: readonly string[];
      readonly loweredMins: boolean;
      readonly unimposed: readonly string[];
      readonly soften: Loose | null;
    };
  }[];
};

export const RecordBodyFileSchema: z.ZodType<RecordBodyFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  cases: z.array(
    z.looseObject({
      name: z.string(),
      row: z.looseObject({
        itemText: z.string().nullable(),
        modVector: z.string().nullable(),
        queryBody: z.string(),
        populationSwap: looseSchema.nullable(),
        droppedMods: z.array(z.string()).optional(),
        loweredMins: z.boolean().optional(),
        unimposed: z.array(z.string()).optional(),
        soften: looseSchema.optional(),
      }),
      league: z.string(),
      searchTotal: z.number(),
      divineChaos: z.number().nullable(),
      nowMs: z.number(),
      expected: z.looseObject({
        modVector: z.array(z.looseObject({ id: z.string() })),
        queryBody: looseSchema,
        populationSwap: looseSchema.nullable(),
        droppedMods: z.array(z.string()),
        loweredMins: z.boolean(),
        unimposed: z.array(z.string()),
        soften: looseSchema.nullable(),
      }),
    }),
  ),
});

export const loadRecordBody = (): RecordBodyFile =>
  loadFixture(oldPricerPath('record-body.json'), RecordBodyFileSchema, 'RecordBodyFile');
