// The Economy route (S15c R12 to R16, S31 R9): GET /hub/data/economy/lines over the stored PoE2 passes, the index held per newest
// row id, and with `game=poe1` over the stored ninja-poe1 pass.
import {
  ApiErrorSchema,
  EconomyAnswerSchema,
  EconomyQuerySchema,
  NinjaPriceTableSchema,
  parseJson,
  type ApiError,
  type EconomyAnswer,
  type EconomyQuery,
  type LeagueId,
  type NinjaPriceTable,
  type Result,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { createPoe1Economy, type Poe1EconomySource } from './economy-poe1.ts';
import {
  buildEconomyIndex,
  emptyAnswer,
  fillEconomy,
  windowOf,
  type EconomyIndex,
} from './hub-economy-index.ts';

/** R5: at most this many rows make the window (7 x 24 + 1 hourly passes fit). */
const WINDOW_ROWS = 200;

export type EconomyRouteDeps = {
  readonly newest: NinjaStore['newest'];
  readonly league: () => LeagueId | null;
  /** R16: one event-loop turn between two parses (`setImmediate` in production). */
  readonly yieldTurn: () => Promise<void>;
  /** S16 A16: the PoE2 league epoch; a newest pass downloaded before it shows no current rates. Null with none. */
  readonly notBeforeMs: () => number | null;
  /** Whether a PoE2 unique's lines differ from copy to copy. */
  readonly linesVary: (name: string) => boolean;
  /** S31 R9: the PoE1 pass of this request, Err while the PoE1 store is not open. Absent: no PoE1 source, refused the same way. */
  readonly poe1?: () => Result<Poe1EconomySource, unknown>;
};

type Pass = NonNullable<EconomyAnswer['pass']>;
type Tables = ReadonlyMap<number, NinjaPriceTable | null>;

/** One build's result: `index` null when the newest row's prices does not read (R11). */
type Built = {
  readonly forId: number;
  readonly pass: Pass;
  readonly index: EconomyIndex | null;
  readonly tables: Tables;
};

/** One league's held state, replaced whole: a build of an older league never writes the new one's. */
type Held = {
  readonly league: LeagueId;
  readonly built: Built | null;
  readonly building: Promise<Built | null> | null;
};

// R14: the store's detail goes to the log through the error handler, never to the caller.
const rowsOrThrow = (read: Result<NinjaPassRow[], { readonly detail: string }>): NinjaPassRow[] => {
  if (!read.ok) {
    throw new Error('economy read failed', { cause: new Error(read.error.detail) });
  }
  return read.value;
};

const tableOf = (row: NinjaPassRow): NinjaPriceTable | null => {
  const parsed = parseJson(row.prices, NinjaPriceTableSchema, 'NinjaPriceTable');
  return parsed.ok ? parsed.value : null;
};

/** R15, R16: the window's tables, oldest first, a held one reused and a new one parsed one per turn. */
const tablesOf = async (
  deps: EconomyRouteDeps,
  window: readonly NinjaPassRow[],
  old: Tables,
): Promise<Map<number, NinjaPriceTable | null>> => {
  const tables = new Map<number, NinjaPriceTable | null>();
  for (const row of window) {
    const held = old.has(row.id);
    if (!held) {
      await deps.yieldTurn();
    }
    tables.set(row.id, held ? (old.get(row.id) ?? null) : tableOf(row));
  }
  return tables;
};

/** R15: reads the window once and builds the index once. */
const buildWindow = async (
  deps: EconomyRouteDeps,
  league: LeagueId,
  old: Tables,
): Promise<Built | null> => {
  const rows = rowsOrThrow(deps.newest(league, WINDOW_ROWS));
  const newest = rows[0];
  if (newest === undefined) {
    return null;
  }
  const ids = new Set(windowOf(rows));
  const window = rows.filter((r) => ids.has(r.id)).reverse();
  const tables = await tablesOf(deps, window, old);
  return {
    forId: newest.id,
    pass: { id: newest.id, ts: newest.ts, downloadedMs: newest.first_download_ms },
    index: buildEconomyIndex(
      window.map((r) => ({ id: r.id, ts: r.ts, table: tables.get(r.id) ?? null })),
    ),
    tables,
  };
};

const readyAnswer = (
  league: LeagueId,
  { pass, index }: { readonly pass: Pass; readonly index: EconomyIndex },
  { query, linesVary }: Pick<EconomyRouteDeps, 'linesVary'> & { readonly query: EconomyQuery },
): EconomyAnswer => {
  const page = fillEconomy(index, query);
  return {
    ok: true,
    league,
    state: 'ready',
    pass,
    divineChaos: index.divineChaos,
    exaltedChaos: index.exaltedChaos,
    ...page,
    rows: page.rows.map((row) =>
      row.category.startsWith('Unique') && linesVary(row.name) ? { ...row, linesVary: true } : row,
    ),
  };
};

/** R13, R15, R16: the answer for one query. The held state lives in this closure, one per registration. */
const economyReader = (deps: EconomyRouteDeps) => {
  let held: Held | null = null;

  // One build in flight per league: every request during it awaits the same promise.
  const startBuild = async (current: Held): Promise<Built | null> => {
    const { league } = current;
    const building = buildWindow(deps, league, current.built?.tables ?? new Map())
      .then((built) => {
        if (held?.league === league && built !== null) {
          held = { ...held, built };
        }
        return built;
      })
      .finally(() => {
        if (held?.league === league) {
          held = { ...held, building: null };
        }
      });
    held = { ...current, building };
    return building;
  };

  const round = async (league: LeagueId, headId: number): Promise<void> => {
    const current = held;
    if (current?.league !== league || current.built?.forId === headId) {
      return;
    }
    await (current.building ?? startBuild(current));
  };

  const builtFor = async (league: LeagueId, headId: number): Promise<Built | null> => {
    // A joined build may predate the head this request read: one more round catches it up.
    await round(league, headId);
    await round(league, headId);
    return held?.league === league ? held.built : null;
  };

  return async (query: EconomyQuery): Promise<EconomyAnswer> => {
    const league = deps.league();
    if (league === null) {
      return emptyAnswer(null, 'no-league');
    }
    if (held?.league !== league) {
      held = { league, built: null, building: null };
    }
    const head = rowsOrThrow(deps.newest(league, 1))[0];
    // S16 A16 (review W2): a newest pass from before the league epoch priced another economy under this name.
    if (head === undefined || head.first_download_ms < (deps.notBeforeMs() ?? -Infinity)) {
      return emptyAnswer(league, 'no-pass');
    }
    const built = await builtFor(league, head.id);
    if (built === null || built.index === null) {
      return emptyAnswer(league, 'unreadable');
    }
    const { pass, index } = built;
    return readyAnswer(league, { pass, index }, { query, linesVary: deps.linesVary });
  };
};

const UNAVAILABLE = 503;
const poe1Unavailable = (): ApiError =>
  ApiErrorSchema.parse({ code: 'internal_error', message: 'PoE1 store unavailable' });

const zodScope = (instance: FastifyInstance) => instance.withTypeProvider<ZodTypeProvider>();

const routes =
  (deps: EconomyRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = zodScope(instance);
    const answer = economyReader(deps);
    const answerPoe1 = createPoe1Economy();
    // Every refusal, the schema's 400 included, is the one ApiError handler's (R12).
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/hub/data/economy/lines',
      {
        schema: {
          querystring: EconomyQuerySchema,
          response: {
            ...GUARD_REPLIES,
            200: EconomyAnswerSchema,
            400: ApiErrorSchema,
            500: ApiErrorSchema,
            503: ApiErrorSchema,
          },
        },
      },
      async (request, reply) => {
        if (request.query.game !== 'poe1') {
          return answer(request.query);
        }
        const source = deps.poe1?.();
        return source?.ok === true
          ? answerPoe1(source.value, request.query)
          : reply.code(UNAVAILABLE).send(poe1Unavailable());
      },
    );
    done();
  };

/** Registers GET /hub/data/economy/lines in its own scope (R12). The token guard of createServer runs before it. */
export const registerEconomyRoute = async (
  routesApp: FastifyInstance,
  deps: EconomyRouteDeps,
): Promise<void> => {
  await routesApp.register(routes(deps));
};
