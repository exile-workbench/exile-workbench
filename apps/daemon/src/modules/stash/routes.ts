// The /stash routes (S29 R15): the league's tabs and their one toggle, the snapshots and their items, read on the
// store's read connection behind the daemon's token guard. PoE1 is the only game with a stash (D-S29-4).
import {
  ApiErrorSchema,
  GameSchema,
  LeagueIdSchema,
  StashSnapshotItemsAnswerSchema,
  StashSnapshotsAnswerSchema,
  StashTabsAnswerSchema,
  StashTrackBodySchema,
  type ApiError,
  type Game,
  type LeagueId,
  type Result,
  type StashSnapshotItemsAnswer,
  type StashSnapshotsAnswer,
  type StashTabsAnswer,
} from '@exile-workbench/contracts';
import type { StashStore } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';

const ID_MAX = 100;
const CURSOR_MAX = 200;
const SNAPSHOTS_MAX = 200;
const ITEMS_MAX = 500;
const DEFAULT_LIMIT = 100;
// TS-MOD-25: an account's tabs, first `limit` in their order, `truncated: true` when more were cut. The cap is far over an
// account's tab count and is the default, so a caller that names no limit gets every tab it got before.
const TABS_MAX = 1000;

type Store = Pick<StashStore, 'tabs' | 'setTracked' | 'snapshots' | 'items' | 'itemsPruned'>;

export type StashRouteDeps = {
  readonly store: () => Result<Store, unknown>;
  /** The configured PoE1 league, what an absent `league` means. */
  readonly league: () => LeagueId | null;
};

type Refusal = { readonly status: 400 | 404 | 503; readonly body: ApiError };
type Refused = { readonly ok: false; readonly error: Refusal };
type Asked = { readonly league?: LeagueId | undefined; readonly game?: Game | undefined };
type Side = { readonly store: Store; readonly league: LeagueId };
type TabsAsked = Asked & { readonly limit: number };

const refused = (status: Refusal['status'], body: ApiError): Refused => ({
  ok: false,
  error: { status, body: ApiErrorSchema.parse(body) },
});

const notFound = (message: string): Refused => refused(404, { code: 'not_found', message });
const unavailable = (message: string): Refused => refused(503, { code: 'internal_error', message });
const stashFailed = (): Refused => unavailable('the stash is unavailable');

/** The asked game's stash: PoE2 has none, PoE1's only while its store is open. */
const storeOf = (deps: StashRouteDeps, game: Game | undefined): Result<Store, Refusal> => {
  if (game === 'poe2') {
    return notFound('no PoE2 stash');
  }
  const opened = deps.store();
  return opened.ok ? opened : unavailable('PoE1 store unavailable');
};

const sideOf = (deps: StashRouteDeps, asked: Asked): Result<Side, Refusal> => {
  const store = storeOf(deps, asked.game);
  if (!store.ok) {
    return store;
  }
  const league = asked.league ?? deps.league();
  return league === null
    ? refused(400, { code: 'bad_request', message: 'no PoE1 league' })
    : { ok: true, value: { store: store.value, league } };
};

type Tabs = StashTabsAnswer['tabs'];

/** The first `limit` tabs; a written tab past them takes the last place, so the Hub finds the write it made. */
const keptTabs = (all: Tabs, limit: number, written: string | null): Tabs => {
  const kept = all.slice(0, limit);
  const tab = written === null ? undefined : all.find((t) => t.id === written);
  return tab === undefined || kept.includes(tab) ? kept : [...kept.slice(0, limit - 1), tab];
};

const tabsOf = (
  { store, league }: Side,
  limit: number,
  written: string | null = null,
): Result<StashTabsAnswer, Refusal> => {
  const tabs = store.tabs(league);
  if (!tabs.ok) {
    return stashFailed();
  }
  const kept = keptTabs(tabs.value, limit, written);
  const mark = tabs.value.length > limit ? { truncated: true as const } : {};
  return { ok: true, value: { league, tabs: kept, ...mark } };
};

const tabsAnswer = (deps: StashRouteDeps, asked: TabsAsked): Result<StashTabsAnswer, Refusal> => {
  const side = sideOf(deps, asked);
  return side.ok ? tabsOf(side.value, asked.limit) : side;
};

/** R15: the only write. One answer whether the tab changed or already held the choice. */
const trackAnswer = async (
  deps: StashRouteDeps,
  put: { readonly asked: TabsAsked; readonly id: string; readonly tracked: boolean },
): Promise<Result<StashTabsAnswer, Refusal>> => {
  const side = sideOf(deps, put.asked);
  if (!side.ok) {
    return side;
  }
  const set = await side.value.store.setTracked(side.value.league, put.id, put.tracked);
  if (set.ok) {
    return tabsOf(side.value, put.asked.limit, put.id);
  }
  return set.error === 'not-found' ? notFound('no such stash tab') : stashFailed();
};

const snapshotsAnswer = (
  deps: StashRouteDeps,
  query: Asked & { readonly limit: number; readonly before?: number | undefined },
): Result<StashSnapshotsAnswer, Refusal> => {
  const side = sideOf(deps, query);
  if (!side.ok) {
    return side;
  }
  const { store, league } = side.value;
  const page = store.snapshots(league, query.before ?? null, query.limit);
  if (!page.ok) {
    return stashFailed();
  }
  const next = page.value.length < query.limit ? null : (page.value.at(-1)?.id ?? null);
  return { ok: true, value: { league, snapshots: page.value, next } };
};

/** `<tabId>/<itemId>`: GGG's tab id holds no slash. */
const cursorOf = (text: string): { readonly tabId: string; readonly itemId: string } => {
  const cut = text.indexOf('/');
  return { tabId: text.slice(0, cut), itemId: text.slice(cut + 1) };
};

type AskedItems = {
  readonly id: number;
  readonly game?: Game | undefined;
  readonly limit: number;
  readonly after?: string | undefined;
};

const itemsPageOf = (
  store: Store,
  asked: AskedItems,
): Result<StashSnapshotItemsAnswer, Refusal> => {
  const after = asked.after === undefined ? null : cursorOf(asked.after);
  const page = store.items(asked.id, after, asked.limit);
  if (!page.ok) {
    return stashFailed();
  }
  const last = page.value.length < asked.limit ? undefined : page.value.at(-1);
  const next = last === undefined ? null : `${last.tabId}/${last.itemId}`;
  return { ok: true, value: { id: asked.id, items: page.value, next } };
};

const itemsAnswer = (
  deps: StashRouteDeps,
  asked: AskedItems,
): Result<StashSnapshotItemsAnswer, Refusal> => {
  const store = storeOf(deps, asked.game);
  if (!store.ok) {
    return store;
  }
  const pruned = store.value.itemsPruned(asked.id);
  if (!pruned.ok) {
    return stashFailed();
  }
  // R16: what a delete has not reached yet is no list of the snapshot.
  return pruned.value
    ? { ok: true, value: { id: asked.id, items: [], next: null, itemsPruned: true } }
    : itemsPageOf(store.value, asked);
};

const limitTo = (max: number, fallback = DEFAULT_LIMIT) =>
  z.coerce.number().int().min(1).max(max).default(fallback);
const askedShape = () => ({ league: LeagueIdSchema.optional(), game: GameSchema.optional() });
const tabsQuery = () =>
  z.strictObject({
    ...askedShape(),
    limit: limitTo(TABS_MAX, TABS_MAX),
  });
const rowId = () => z.coerce.number().int().min(1);

const REFUSALS = {
  ...GUARD_REPLIES,
  400: ApiErrorSchema,
  404: ApiErrorSchema,
  500: ApiErrorSchema,
  503: ApiErrorSchema,
} as const;

const registerTabs = (scope: FastifyInstance, deps: StashRouteDeps): void => {
  const app = scope.withTypeProvider<ZodTypeProvider>();
  app.get(
    '/stash/tabs',
    {
      schema: {
        querystring: tabsQuery(),
        response: { 200: StashTabsAnswerSchema, ...REFUSALS },
      },
    },
    async (request, reply) => {
      const answer = tabsAnswer(deps, request.query);
      return answer.ok ? answer.value : reply.code(answer.error.status).send(answer.error.body);
    },
  );
  app.put(
    '/stash/tabs/:id',
    {
      schema: {
        params: z.strictObject({ id: z.string().min(1).max(ID_MAX) }),
        querystring: tabsQuery(),
        body: StashTrackBodySchema,
        response: { 200: StashTabsAnswerSchema, ...REFUSALS },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const { tracked } = request.body;
      const answer = await trackAnswer(deps, { asked: request.query, id, tracked });
      return answer.ok ? answer.value : reply.code(answer.error.status).send(answer.error.body);
    },
  );
};

const registerSnapshots = (scope: FastifyInstance, deps: StashRouteDeps): void => {
  const app = scope.withTypeProvider<ZodTypeProvider>();
  app.get(
    '/stash/snapshots',
    {
      schema: {
        querystring: z.strictObject({
          ...askedShape(),
          limit: limitTo(SNAPSHOTS_MAX),
          before: rowId().optional(),
        }),
        response: { 200: StashSnapshotsAnswerSchema, ...REFUSALS },
      },
    },
    async (request, reply) => {
      const answer = snapshotsAnswer(deps, request.query);
      return answer.ok ? answer.value : reply.code(answer.error.status).send(answer.error.body);
    },
  );
  app.get(
    '/stash/snapshots/:id',
    {
      schema: {
        params: z.strictObject({ id: rowId() }),
        querystring: z.strictObject({
          game: GameSchema.optional(),
          limit: limitTo(ITEMS_MAX),
          after: z
            .string()
            .max(CURSOR_MAX)
            .regex(/^[^/]+\/./u)
            .optional(),
        }),
        response: { 200: StashSnapshotItemsAnswerSchema, ...REFUSALS },
      },
    },
    async (request, reply) => {
      const answer = itemsAnswer(deps, { ...request.query, id: request.params.id });
      return answer.ok ? answer.value : reply.code(answer.error.status).send(answer.error.body);
    },
  );
};

const routes =
  (deps: StashRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    instance.setErrorHandler(apiErrorHandler);
    registerTabs(instance, deps);
    registerSnapshots(instance, deps);
    done();
  };

/** Registers the four routes in their own scope. The token guard of createServer runs before them. */
export const registerStashRoutes = async (
  app: FastifyInstance,
  deps: StashRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
