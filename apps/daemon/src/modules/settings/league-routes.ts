// POST /leagues/switch and POST /leagues/dismiss (S16 R38, R39, amendment of 09.12.2026): a listed league written into
// the `trade` section through S5's one writer and read back before the answer; the offered league dismissed. Token
// required (the root guards, ADR-0009): no route here is open.
import {
  ApiErrorSchema,
  LeagueChoiceAnswerSchema,
  LeagueChoiceSchema,
  isSsfLeague,
  type ApiError,
  type Game,
  type JsonObject,
  type Result,
} from '@exile-workbench/contracts';
import type { LeagueChoice, LeagueChoiceAnswer } from '@exile-workbench/contracts/league-watch';
import { parseLoose } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback, FastifyReply } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { SettingsFile } from '../../define-module.ts';
import type { LeagueWatchRunner } from './league-watch.ts';

export type LeagueRouteDeps = {
  readonly file: SettingsFile;
  readonly watch: Pick<LeagueWatchRunner, 'listOf' | 'reread' | 'dismiss'>;
  /** `ctx.leagueOf(game)`, read per call (S25 R8a): the read-back after the write. */
  readonly leagueOf: (game: Game) => string | null;
  readonly publish: (kind: string, data: JsonObject) => void;
};

const BODY_LIMIT_BYTES = 1024;
const JSON_TYPE = 'application/json';
const TRADE = 'trade';
const MEMBER = { poe1: 'poe1League', poe2: 'poe2League' } as const satisfies Readonly<
  Record<Game, string>
>;

type Refusal = { readonly status: 400 | 409 | 500; readonly body: ApiError };

const refusal = (
  status: Refusal['status'],
  body: Pick<ApiError, 'code' | 'message'>,
  details?: Readonly<Record<string, string>>,
): Refusal => ({
  status,
  body: { ...body, ...(details === undefined ? {} : { details }) },
});

const NOT_LISTED = 'the league is not on the trade site list';

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const mediaTypeOf = (header: string | undefined): string =>
  (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';

/** The stored `trade` section's known members (a newer build's unknown ones S5 keeps on its own). */
const tradeSectionOf = (file: SettingsFile): Readonly<Record<string, unknown>> => {
  const raw = file.read()[TRADE];
  const schema = file.schemas.get(TRADE);
  if (schema === undefined || !isObject(raw)) {
    return {};
  }
  const loose = parseLoose(TRADE, schema, raw);
  return loose.ok && isObject(loose.value.value) ? loose.value.value : {};
};

/** R38's refusals before any write: the list unknown (409), an SSF league or one off the list (400). */
const choiceRefusal = (list: readonly string[] | null, choice: LeagueChoice): Refusal | null => {
  if (list === null) {
    return refusal(
      409,
      { code: 'conflict', message: 'the league list is unknown, nothing was changed' },
      { game: choice.game },
    );
  }
  // Review C1: an SSF league is listed but holds no trade listings; pricing in it answers nothing.
  if (isSsfLeague(choice.league)) {
    return refusal(
      400,
      { code: 'bad_request', message: 'an SSF league has no trade listings to price from' },
      { game: choice.game, league: choice.league },
    );
  }
  return list.includes(choice.league)
    ? null
    : refusal(
        400,
        { code: 'bad_request', message: NOT_LISTED },
        { game: choice.game, league: choice.league },
      );
};

/** The refusals a fresh list may lift: the list unknown (409) or the league off it (400). */
const liftable = (refused: Refusal | null, list: readonly string[] | null): refused is Refusal =>
  refused !== null && (list === null || refused.body.message === NOT_LISTED);

/**
 * R38 (amendment of 10.12.2026, review W3): a league off the held list, or no list held, forces one fresh read (the
 * watch's throttled `reread`) before the refusal, so a league GGG opened since the last read switches at once; a failed
 * read answers the same refusal with its reason in `details.read`.
 */
const refusalAfterReread = async (
  deps: LeagueRouteDeps,
  choice: LeagueChoice,
): Promise<Refusal | null> => {
  const list = deps.watch.listOf(choice.game);
  const refused = choiceRefusal(list, choice);
  if (!liftable(refused, list)) {
    return refused;
  }
  const failure = await deps.watch.reread(choice.game);
  return failure === null
    ? choiceRefusal(deps.watch.listOf(choice.game), choice)
    : {
        ...refused,
        body: { ...refused.body, details: { ...refused.body.details, read: failure } },
      };
};

/** R38: one switch, after the ones before it (call order), the league read back before Ok. */
const switchOnce = async (
  deps: LeagueRouteDeps,
  choice: LeagueChoice,
): Promise<Result<LeagueChoiceAnswer, Refusal>> => {
  const refused = await refusalAfterReread(deps, choice);
  if (refused !== null) {
    return { ok: false, error: refused };
  }
  const next = { ...tradeSectionOf(deps.file), [MEMBER[choice.game]]: choice.league };
  const written = await deps.file.update(TRADE, next);
  if (!written.ok) {
    return {
      ok: false,
      error: refusal(
        500,
        { code: 'internal_error', message: 'the settings file was not written' },
        {
          code: written.error.code,
        },
      ),
    };
  }
  // CR6: written first, published second.
  deps.publish('settings.changed', { section: TRADE });
  if (deps.leagueOf(choice.game) !== choice.league) {
    return {
      ok: false,
      error: refusal(500, {
        code: 'internal_error',
        message: 'the league did not read back after the write',
      }),
    };
  }
  return { ok: true, value: { ok: true, game: choice.game, league: choice.league } };
};

const answers = {
  ...GUARD_REPLIES,
  200: LeagueChoiceAnswerSchema,
  400: ApiErrorSchema,
  409: ApiErrorSchema,
  413: ApiErrorSchema,
  415: ApiErrorSchema,
  500: ApiErrorSchema,
} as const;

// Fastify parses text/plain too: anything but JSON is refused before the handler.
const jsonOnly = async (
  request: { readonly headers: Readonly<Record<string, string | string[] | undefined>> },
  reply: FastifyReply,
): Promise<FastifyReply | undefined> => {
  const type = request.headers['content-type'];
  const media = mediaTypeOf(typeof type === 'string' ? type : undefined);
  if (media === JSON_TYPE) {
    return undefined;
  }
  return reply
    .code(415)
    .send({ code: 'unsupported_media_type', message: 'the content type is not supported' });
};

const routes =
  (deps: LeagueRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    // R38: one switch at a time in call order, so the last one sent is the league configured at the end.
    let tail: Promise<unknown> = Promise.resolve();
    const options = {
      bodyLimit: BODY_LIMIT_BYTES,
      schema: { body: LeagueChoiceSchema, response: answers },
      preValidation: jsonOnly,
    } as const;
    scope.post('/leagues/switch', options, async (request, reply) => {
      const run = tail.then(async () => switchOnce(deps, request.body));
      tail = run.catch(() => undefined);
      const result = await run;
      return result.ok ? result.value : reply.code(result.error.status).send(result.error.body);
    });
    scope.post('/leagues/dismiss', options, async (request, reply) => {
      const { game, league } = request.body;
      if (!(await deps.watch.dismiss(game, league))) {
        const refused = refusal(
          409,
          { code: 'conflict', message: 'the league is not the one offered' },
          { game },
        );
        return reply.code(refused.status).send(refused.body);
      }
      return { ok: true, game, league } as const;
    });
    done();
  };

/** Registers the two league routes in their own scope. Await it before the server listens. */
export const registerLeagueRoutes = async (
  app: FastifyInstance,
  deps: LeagueRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
