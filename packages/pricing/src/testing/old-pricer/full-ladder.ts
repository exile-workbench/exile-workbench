// full-ladder.json: the old ladder's searches, fetches and result per archived and synthetic case (AC29, AC40, AC44).
import { z } from 'zod';
import {
  bandSchema,
  modeSchema,
  tradeListingSchema,
  type Band,
  type Mode,
  type TradeListing,
} from './parts.ts';
import { loadFixture, oldPricerPath } from './read.ts';

type ScriptAnswer = {
  readonly total?: number | undefined;
  readonly ids?: readonly string[] | undefined;
  readonly error?: { readonly code: number; readonly message: string } | undefined;
};

type LadderInput = {
  readonly shape: string;
  readonly itemText: string;
  readonly league: string;
  readonly priority: string;
  readonly nowMs: number;
  /** Trade tags to chaos, and on some cases `byRefName`: currency names to chaos. */
  readonly rates: Readonly<Record<string, number | Readonly<Record<string, number>>>>;
  readonly market: {
    readonly script?: readonly ScriptAnswer[] | undefined;
    readonly rest?: ScriptAnswer | undefined;
    readonly searches?: Readonly<Record<string, ScriptAnswer>> | undefined;
  };
  readonly listings: Readonly<Record<string, TradeListing>>;
  readonly accountName?: string | undefined;
};

type LadderResult = {
  readonly status: string;
  readonly band: Band | null;
  readonly mode: Mode | null;
  readonly medianChaos: number;
  readonly comparables: number;
  readonly searchesUsed: number;
  readonly steps: readonly {
    readonly index: number;
    readonly kind: string;
    readonly mods: number;
    readonly total: number | null;
    readonly verdict?: { readonly kind: string } | undefined;
  }[];
  readonly rungs: readonly {
    readonly droppedText: string;
    readonly totalBefore: number;
    readonly totalAfter: number;
  }[];
  readonly strictAnchor: {
    readonly rung: number;
    readonly total: number;
    readonly asks: readonly number[];
    readonly ownAsks: readonly number[];
    readonly applied: boolean;
    readonly relaxedLow: number | null;
  } | null;
  readonly floor: {
    readonly band: Band;
    readonly median: number;
    readonly comparables: number;
    readonly total: number;
  } | null;
};

type FullLadderFile = {
  readonly generator: string;
  readonly source: string;
  readonly cases: readonly {
    readonly name: string;
    readonly kind: 'archived' | 'synthetic';
    readonly searches: readonly {
      readonly requestText: string;
      readonly total: number | null;
      readonly resultIds: readonly string[];
    }[];
    readonly fetches: readonly { readonly queryId: string; readonly ids: readonly string[] }[];
    readonly result?: LadderResult | undefined;
    readonly error?: string | undefined;
    readonly input?: LadderInput | undefined;
  }[];
};

const scriptAnswerSchema = z.looseObject({
  total: z.number().optional(),
  ids: z.array(z.string()).optional(),
  error: z.looseObject({ code: z.number(), message: z.string() }).optional(),
});

const ladderInputSchema = z.looseObject({
  shape: z.string(),
  itemText: z.string(),
  league: z.string(),
  priority: z.string(),
  nowMs: z.number(),
  rates: z.record(z.string(), z.union([z.number(), z.record(z.string(), z.number())])),
  market: z.looseObject({
    script: z.array(scriptAnswerSchema).optional(),
    rest: scriptAnswerSchema.optional(),
    searches: z.record(z.string(), scriptAnswerSchema).optional(),
  }),
  listings: z.record(z.string(), tradeListingSchema),
  accountName: z.string().optional(),
});

const ladderResultSchema = z.looseObject({
  status: z.string(),
  band: bandSchema.nullable(),
  mode: modeSchema.nullable(),
  medianChaos: z.number(),
  comparables: z.number(),
  searchesUsed: z.number(),
  steps: z.array(
    z.looseObject({
      index: z.number(),
      kind: z.string(),
      mods: z.number(),
      total: z.number().nullable(),
      verdict: z.looseObject({ kind: z.string() }).optional(),
    }),
  ),
  rungs: z.array(
    z.looseObject({ droppedText: z.string(), totalBefore: z.number(), totalAfter: z.number() }),
  ),
  strictAnchor: z
    .looseObject({
      rung: z.number(),
      total: z.number(),
      asks: z.array(z.number()),
      ownAsks: z.array(z.number()),
      applied: z.boolean(),
      relaxedLow: z.number().nullable(),
    })
    .nullable(),
  floor: z
    .looseObject({
      band: bandSchema,
      median: z.number(),
      comparables: z.number(),
      total: z.number(),
    })
    .nullable(),
});

export const FullLadderFileSchema: z.ZodType<FullLadderFile> = z.looseObject({
  generator: z.string(),
  source: z.string(),
  cases: z.array(
    z.looseObject({
      name: z.string(),
      kind: z.enum(['archived', 'synthetic']),
      searches: z.array(
        z.looseObject({
          requestText: z.string(),
          total: z.number().nullable(),
          resultIds: z.array(z.string()),
        }),
      ),
      fetches: z.array(z.looseObject({ queryId: z.string(), ids: z.array(z.string()) })),
      result: ladderResultSchema.optional(),
      error: z.string().optional(),
      input: ladderInputSchema.optional(),
    }),
  ),
});

export const loadFullLadder = (): FullLadderFile =>
  loadFixture(oldPricerPath('full-ladder.json'), FullLadderFileSchema, 'FullLadderFile');
