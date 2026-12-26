// The EE2 reads (S17 R20-R23): GET /ninja/ee2/namespace-map and GET /ninja/ee2/overview?league=, behind the daemon's
// token like every route but GET /status. Neither sends a request: the overview is the stored row's blob, built once per row.
import {
  ApiErrorSchema,
  LeagueIdSchema,
  type LeagueId,
  type NinjaPriceTable,
  type Result,
} from '@exile-workbench/contracts';
import {
  ee2Blob,
  ee2NamespaceMap,
  refusalOfMissingView,
  type NinjaView,
} from '@exile-workbench/pricing';
import type { NinjaStore } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback, FastifyReply } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';

const OK = 200;
const UNAVAILABLE = 503;
const JSON_TYPE = 'application/json; charset=utf-8';

const HELD_TEXT =
  'only the Currency answer of the poe.ninja pass under way is held, no pass is stored yet';
const UNREADABLE_TEXT = 'the stored poe.ninja pass has no readable payload';
const NO_LEAGUE_TEXT = 'no PoE2 league is configured';

/** S17 R20: a blob, or why the row has none. */
type BlobResult = Result<string, 'unreadable-payload'>;

/** The 503 body (S17 data `Ee2Unavailable`). */
type Ee2Unavailable = { readonly ok: false; readonly reason: string; readonly error: string };

// Built per registration: a module-level schema would be a module-level call.
const responses = () => ({
  ...GUARD_REPLIES,
  200: z.string(),
  503: z.strictObject({ ok: z.literal(false), reason: z.string(), error: z.string() }),
  500: ApiErrorSchema,
});

type Answer =
  | { readonly status: typeof OK; readonly body: string }
  | { readonly status: typeof UNAVAILABLE; readonly body: Ee2Unavailable };

export type Ee2RouteDeps = {
  /** The ninja view (S8 R16): a read marks interest and, with no servable pass, calls runNow. */
  readonly view: (league: LeagueId | null) => NinjaView;
  /** One row's payload (S17 R16): `''` once moved cold, null for an unknown id. */
  readonly payloadOf: NinjaStore['payloadOf'];
  /** The runtime's per-league blob memo (R23): `build` runs only for a row the memo does not hold. */
  readonly blobOf: (league: LeagueId, rowId: number, build: () => BlobResult) => BlobResult;
  readonly logger: { readonly warn: (fields: Readonly<Record<string, unknown>>) => void };
};

type Row = { readonly league: LeagueId; readonly rowId: number; readonly table: NinjaPriceTable };

const unavailable = (reason: string, error: string): Answer => ({
  status: UNAVAILABLE,
  body: { ok: false, reason, error },
});

// R17, R20: a payload '' (moved cold), absent or failing ee2Blob is unreadable, logged here once: the memo keeps the answer.
const builtBlob = (deps: Ee2RouteDeps, row: Row): BlobResult => {
  const payload = deps.payloadOf(row.rowId);
  const text = payload.ok ? payload.value : null;
  const blob = text === null || text === '' ? null : ee2Blob({ payload: text, table: row.table });
  if (blob?.ok === true) {
    return { ok: true, value: blob.value };
  }
  const why = payload.ok ? (blob?.error.reason ?? 'no-payload') : 'store-read';
  deps.logger.warn({ event: 'ninja.ee2-unreadable', league: row.league, rowId: row.rowId, why });
  return { ok: false, error: 'unreadable-payload' };
};

const missingOf = (view: Extract<NinjaView, { kind: 'missing' }>): Answer => {
  const refusal = refusalOfMissingView(view);
  return unavailable(view.reason, 'text' in refusal ? refusal.text : NO_LEAGUE_TEXT);
};

// R20, R23: the stored row's blob from the memo, built once per row.
const storedOf = (deps: Ee2RouteDeps, league: LeagueId, served: Row | null): Answer => {
  if (served === null) {
    return unavailable('unreadable-payload', UNREADABLE_TEXT);
  }
  const blob = deps.blobOf(league, served.rowId, () => builtBlob(deps, served));
  return blob.ok
    ? { status: OK, body: blob.value }
    : unavailable('unreadable-payload', UNREADABLE_TEXT);
};

const overviewOf = (deps: Ee2RouteDeps, league: LeagueId): Answer => {
  const view = deps.view(league);
  if (view.kind === 'missing') {
    return missingOf(view);
  }
  if (view.from.source !== 'archived') {
    return unavailable('held', HELD_TEXT);
  }
  const rowId = view.from.overviewId;
  return storedOf(deps, league, rowId === undefined ? null : { league, rowId, table: view.table });
};

// A string payload skips the response serializer: the blob goes out as built.
const send = (reply: FastifyReply, answer: Answer): void => {
  reply
    .code(answer.status)
    .type(JSON_TYPE)
    .send(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
};

const routes =
  (deps: Ee2RouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    // A bad league is the schema's 400, answered as an ApiError like every route's.
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/ninja/ee2/namespace-map',
      { schema: { querystring: z.strictObject({}), response: responses() } },
      (_request, reply) => {
        send(reply, { status: OK, body: ee2NamespaceMap() });
      },
    );
    scope.get(
      '/ninja/ee2/overview',
      {
        schema: { querystring: z.strictObject({ league: LeagueIdSchema }), response: responses() },
      },
      (request, reply) => {
        send(reply, overviewOf(deps, request.query.league));
      },
    );
    done();
  };

/** Registers the two EE2 reads in their own scope (R20-R22). The token guard of createServer runs before each. */
export const registerEe2Routes = async (
  app: FastifyInstance,
  deps: Ee2RouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
