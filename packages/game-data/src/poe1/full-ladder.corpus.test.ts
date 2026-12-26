// @layer module. S23 R24, AC19: every case of the old ladder's full-ladder.json with an item text replays under the PoE1
// policy over APT's builder and the case's recorded market, and sends the old searches in order with the old status,
// price and band, except the cases of poe1-deviations.json; a planted changed search fails naming its case.
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  parseJsonText,
  QueryIdSchema,
  type ListingId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import {
  newRunState,
  priceWalk,
  type Answer,
  type Command,
  type LiquidityView,
  type NinjaView,
  type PricingInput,
  type RateTable,
} from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { GameData } from '../create-game-data.ts';
import { loadPoe1GameData } from './apt-core.testkit.ts';

const OLD = 'packages/pricing/test/fixtures/old-pricer';
const RUN_ID = 'b'.repeat(32);
// A walk yields at most a few dozen commands: past this the generator is looping, not walking.
const MAX_COMMANDS = 1000;
// A trade `error` body on a search is an HTTP 400 `query` error (S3 `TradeError`).
const QUERY_ERROR_STATUS = 400;

const OldListingSchema = z.looseObject({
  id: z.string(),
  listing: z.looseObject({
    indexed: z.string().optional(),
    price: z.looseObject({ amount: z.number(), currency: z.string() }),
    account: z.looseObject({ name: z.string() }).optional(),
  }),
});

const ScriptEntrySchema = z.looseObject({
  total: z.number().optional(),
  ids: z.array(z.string()).optional(),
  error: z.looseObject({ code: z.number().nullable().optional(), message: z.string() }).optional(),
});
type ScriptEntry = z.infer<typeof ScriptEntrySchema>;

const LiquiditySchema = z.array(
  z.looseObject({ stat_id: z.string(), drop_ratio_ewma: z.number(), samples: z.number() }),
);

const CaseSchema = z.looseObject({
  name: z.string(),
  input: z
    .looseObject({
      itemText: z.string(),
      league: z.string(),
      nowMs: z.number(),
      rates: z.looseObject({ byRefName: z.record(z.string(), z.number()) }),
      accountName: z.string().optional(),
      expiredIds: z.array(z.string()).optional(),
      liquidity: LiquiditySchema.optional(),
      market: z.looseObject({
        script: z.array(ScriptEntrySchema).optional(),
        rest: ScriptEntrySchema.optional(),
      }),
      listings: z.record(z.string(), OldListingSchema),
    })
    .optional(),
  searches: z.array(z.looseObject({ requestText: z.string() })),
  pages: z.array(z.array(z.string())).optional(),
  result: z
    .looseObject({
      status: z.string(),
      medianChaos: z.number().nullable(),
      band: z.looseObject({ low: z.number(), high: z.number() }).nullable(),
    })
    .optional(),
});
type Case = z.infer<typeof CaseSchema>;
type CaseInput = NonNullable<Case['input']>;

const DeviationsSchema = z.looseObject({
  deviations: z.array(
    z.looseObject({
      case: z.string(),
      aspect: z.enum(['input', 'searches', 'status', 'price', 'band']),
      detail: z.string(),
      reason: z.string().min(1),
      decision: z.string().min(1),
    }),
  ),
});
type Aspect = z.infer<typeof DeviationsSchema>['deviations'][number]['aspect'];

const read = <T>(file: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFixture(`${OLD}/${file}`), schema, file);
  if (!parsed.ok) {
    throw new Error(`${file}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
  }
  return parsed.value;
};

/** The old case's rates by name as the run's table: chaos per Divine Orb, the one rate a PoE1 run needs (R19). */
const ratesOf = (input: CaseInput): RateTable => {
  const divine = input.rates.byRefName['Divine Orb'] ?? null;
  return {
    rateOf: (currency) => (currency === 'divine' ? divine : null),
    from: { source: 'held', downloadedMs: input.nowMs, bodySha256: '0'.repeat(64) },
  };
};

const ninjaView = (input: CaseInput): NinjaView => ({
  kind: 'missing',
  league: LeagueIdSchema.parse(input.league),
  reason: 'disabled',
  fill: 'idle',
  fillWaitMs: null,
  storeReason: null,
});

/** S30 R3: the case's learned rows as the run's view, the old stat ids being PoE1's trade ids already. */
const liquidityOf = ({ liquidity }: CaseInput): { readonly liquidity?: LiquidityView } =>
  liquidity === undefined
    ? {}
    : {
        liquidity: new Map(
          liquidity.map((row) => [
            row.stat_id,
            { ewma: row.drop_ratio_ewma, samples: row.samples },
          ]),
        ),
      };

// Trade listing ids are alphanumeric (contracts `ListingIdSchema`): the old synthetic ids lose their dashes.
const idOf = (oldId: string): ListingId => ListingIdSchema.parse(oldId.replaceAll('-', ''));

const listingOf = (old: z.infer<typeof OldListingSchema>): Trade2Listing => ({
  id: idOf(old.id),
  listing: {
    ...(old.listing.indexed === undefined ? {} : { indexed: old.listing.indexed }),
    price: {
      type: '~price',
      amount: old.listing.price.amount,
      currency: CurrencyIdSchema.parse(old.listing.price.currency),
    },
    ...(old.listing.account === undefined ? {} : { account: { name: old.listing.account.name } }),
  },
  item: {},
});

const searchAnswer = (entry: ScriptEntry, n: number, text: string): Answer =>
  entry.error === undefined
    ? {
        ok: true,
        value: {
          answer: {
            id: QueryIdSchema.parse(`search-${String(n)}`),
            result: (entry.ids ?? []).map((id) => idOf(id)),
            total: entry.total ?? 0,
          },
          body: text,
          archived: null,
          recordId: null,
        },
      }
    : {
        ok: false,
        error: {
          kind: 'trade-error',
          status: QUERY_ERROR_STATUS,
          code: entry.error.code ?? null,
          message: entry.error.message,
          class: 'query',
        },
      };

/**
 * The case's market: the n-th search answers the script's n-th entry (then `rest`, then 0), a fetch its listings. An id
 * the old run fetched with no row in `listings` came back as a bare listing (the oracle's count pages, S13 AC30).
 */
const marketOf = (c: Case, input: CaseInput): ((command: Command) => Answer) => {
  const pool = new Map<ListingId, Trade2Listing>([
    ...(c.pages ?? [])
      .flat()
      .map((id) => [idOf(id), { id: idOf(id), listing: {}, item: {} }] as const),
    ...Object.values(input.listings).map((old) => [idOf(old.id), listingOf(old)] as const),
  ]);
  const expired = new Set(input.expiredIds ?? []);
  const script = input.market.script ?? [];
  const seen = { searches: 0 };
  return (command) => {
    if (command.kind === 'search') {
      seen.searches += 1;
      const entry = script[seen.searches - 1] ?? input.market.rest ?? { total: 0 };
      return searchAnswer(entry, seen.searches, command.text);
    }
    const gone = expired.has(command.queryId);
    return {
      ok: true,
      value: {
        listings: gone ? [] : command.ids.flatMap((id) => pool.get(id) ?? []),
        missing: gone ? [] : command.ids.filter((id) => !pool.has(id)),
        unasked: [],
        complete: !gone,
        error: null,
        warnings: [],
        archived: [],
      },
    };
  };
};

/** Runs the walk to its end over the market; every search body is kept in order. */
const walkOf = (
  input: PricingInput,
  ctx: Parameters<typeof priceWalk>[1],
  answer: (command: Command) => Answer,
) => {
  const texts: string[] = [];
  const gen = priceWalk(input, ctx);
  let step = gen.next();
  const seen = { commands: 0 };
  while (step.done !== true) {
    seen.commands += 1;
    if (seen.commands > MAX_COMMANDS) {
      throw new Error(`more than ${String(MAX_COMMANDS)} commands`);
    }
    if (step.value.kind === 'search') {
      texts.push(step.value.text);
    }
    step = gen.next(answer(step.value));
  }
  return { texts, result: step.value };
};

// R11's `searchStatRange` 10 widens every rolled bound; the old runs were recorded at 0 (D-S23X-26, D-S23X-37).
const RANGED = ['weapon_filters', 'armour_filters'] as const;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A `{min, max}` bound with its numbers blanked, every other member kept. */
const unbound = (value: unknown): unknown =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).map(
          ([k, v]) => [k, k === 'min' || k === 'max' ? 'ranged' : v] as const,
        ),
      )
    : value;

/** The query with the bounds R11's range moves blanked: each stat row's value and the weapon and armour filters. */
const unranged = (body: unknown): unknown => {
  if (!isRecord(body) || !isRecord(body['query'])) {
    return body;
  }
  const query = body['query'];
  const stats = Array.isArray(query['stats']) ? query['stats'] : [];
  const filters = isRecord(query['filters']) ? query['filters'] : {};
  const ranged = Object.fromEntries(
    Object.entries(filters).map(([group, part]) => {
      if (!RANGED.some((name) => name === group) || !isRecord(part) || !isRecord(part['filters'])) {
        return [group, part] as const;
      }
      const rows = Object.entries(part['filters']).map(([k, v]) => [k, unbound(v)] as const);
      return [group, { ...part, filters: Object.fromEntries(rows) }] as const;
    }),
  );
  const rows = stats.map((group: unknown) =>
    isRecord(group) && Array.isArray(group['filters'])
      ? {
          ...group,
          filters: group['filters'].map((row: unknown) =>
            isRecord(row) ? { ...row, value: unbound(row['value']) } : row,
          ),
        }
      : group,
  );
  return { ...body, query: { ...query, stats: rows, filters: ranged } };
};

/** One search body in a comparable form: its JSON with R11's bounds blanked, the text itself when it is no JSON. */
const canonical = (text: string): string => {
  const parsed = parseJsonText(text);
  return parsed.ok ? JSON.stringify(unranged(parsed.value)) : text;
};

type Mismatch = { readonly case: string; readonly aspect: Aspect; readonly detail: string };

/** What of one case's replay differs from the old run: its input, its searches in order, its status, price and band. */
const mismatchesOf = (gameData: GameData, c: Case): readonly Mismatch[] => {
  const input = c.input;
  if (input === undefined) {
    // The archived cases kept their PoE1 market by body bytes only: no item text to build an input from.
    return [{ case: c.name, aspect: 'input', detail: 'no item text' }];
  }
  const built = gameData.buildInput({
    itemText: input.itemText,
    unidUnique: null,
    league: LeagueIdSchema.parse(input.league),
    trade: { collapse: 'api', currency: null, listed: null },
  });
  if (!built.ok || built.value.kind !== 'input') {
    const why = built.ok ? built.value.kind : `${built.error.reason}: ${built.error.error}`;
    return [{ case: c.name, aspect: 'input', detail: why }];
  }
  const run = built.value.input;
  const poe1 = gameData.poe1;
  const pseudoTables = gameData.pseudoTables();
  const ports = {
    ...liquidityOf(input),
    tierTable: null,
    // S30 R3: the paid ask hands the oracle's pseudo tables, so the replay does.
    ...(pseudoTables === null ? {} : { pseudoTables }),
    poe1TierTable: poe1?.tierTable() ?? null,
    ...(poe1 === undefined ? {} : { poe1Request: poe1.request }),
  };
  const { texts, result } = walkOf(
    run,
    {
      ...ports,
      rates: ratesOf(input),
      ninja: ninjaView(input),
      rng: (): string => RUN_ID,
      ownAccounts: input.accountName === undefined ? [] : [input.accountName],
      nowMs: input.nowMs,
      storeWritable: true,
      runId: RUN_ID,
      state: newRunState(run, ports),
      gateMs: (): number => 1000,
    },
    marketOf(c, input),
  );
  const out: Mismatch[] = [];
  const sent = texts.map((t) => canonical(t));
  const old = c.searches.map((s) => canonical(s.requestText));
  const firstDiff = old.findIndex((text, n) => sent[n] !== text);
  if (sent.length !== old.length || firstDiff !== -1) {
    out.push({
      case: c.name,
      aspect: 'searches',
      detail: `sent ${String(sent.length)} of ${String(old.length)}, first differs at ${String(firstDiff)}`,
    });
  }
  const oldResult = c.result ?? null;
  const status = result.ok ? result.value.status : `refused ${result.error.kind}`;
  if (status !== (oldResult?.status ?? 'threw')) {
    out.push({
      case: c.name,
      aspect: 'status',
      detail: `${status} for ${oldResult?.status ?? 'threw'}`,
    });
  }
  const price = result.ok ? result.value.medianChaos : null;
  if (price !== (oldResult?.medianChaos ?? null)) {
    out.push({
      case: c.name,
      aspect: 'price',
      detail: `${String(price)} for ${String(oldResult?.medianChaos)}`,
    });
  }
  const band = result.ok ? result.value.band : null;
  if (JSON.stringify(band) !== JSON.stringify(oldResult?.band ?? null)) {
    out.push({
      case: c.name,
      aspect: 'band',
      detail: `${JSON.stringify(band)} for ${JSON.stringify(oldResult?.band)}`,
    });
  }
  return out;
};

const keyOf = (m: { readonly case: string; readonly aspect: Aspect }): string =>
  `${m.case} ${m.aspect}`;

/** A deviation with what differs: the list pins each detail, not only its case and aspect (W4). */
const detailOf = (m: { readonly case: string; readonly aspect: Aspect; readonly detail: string }) =>
  `${keyOf(m)}: ${m.detail}`;

describe('PoE1 full ladder', () => {
  const held: { gameData?: GameData } = {};
  const gameData = (): GameData => {
    if (held.gameData === undefined) {
      throw new Error('beforeAll did not load the PoE1 game data');
    }
    return held.gameData;
  };

  beforeAll(async () => {
    held.gameData = await loadPoe1GameData();
  });

  it('every case of full-ladder.json replays under the PoE1 policy with its recorded stat set and sends the old searches in order with the old status, price and band except the cases of poe1-deviations.json, each with its recorded detail, and a planted changed search fails naming its case', () => {
    const cases = read('full-ladder.json', z.looseObject({ cases: z.array(CaseSchema) })).cases;
    const listed = read('poe1-deviations.json', DeviationsSchema).deviations;

    const found = cases.flatMap((c) => mismatchesOf(gameData(), c));
    const clean = cases.find((c) => !found.some((m) => m.case === c.name));
    const planted =
      clean === undefined
        ? []
        : mismatchesOf(gameData(), {
            ...clean,
            searches: clean.searches.map((s, n) =>
              n === 0 ? { ...s, requestText: s.requestText.replace('securable', 'online') } : s,
            ),
          });

    expect(cases).toHaveLength(125);
    expect(new Set(found.map((m) => detailOf(m)))).toEqual(new Set(listed.map((d) => detailOf(d))));
    expect(found).toHaveLength(listed.length);
    expect(planted.map((m) => keyOf(m))).toEqual([`${clean?.name ?? 'no clean case'} searches`]);
  });
});
