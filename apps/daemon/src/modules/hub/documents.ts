// The Hub's documents (S14 R3, R4, R6): GET / leads a browser to /hub/, GET /hub answers 308 to it, each document is served with the token written into its placeholder, only for a top-level page load. openPaths names the exact routes the guards open without a token.
import { ApiErrorSchema } from '@exile-workbench/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES, GuardRefusalSchema, tokenEquals, UNAUTHORIZED } from '../../http/guards.ts';
import type { HubBuild } from '../../start/hub-build.ts';
import { registerAssets } from './assets.ts';
import { DOCUMENT_HEADERS } from './headers.ts';

const NOT_TOP_LEVEL = { ok: false, error: 'not a top-level page load' } as const;
const NOT_BUILT = { code: 'not_found', message: 'the Hub is not built' } as const;

const BUS_PATH = '/bus';
// A document answers text/html: only the guards' replies and the root's 500 are JSON (TS-MOD-24).
const ERROR_ONLY = { response: { ...GUARD_REPLIES, 500: ApiErrorSchema } } as const;
/** A redirect has no body. */
const RedirectSchema = z.undefined();
// R4: a document's framed load is refused 403 by refuseFramed, the same status as the Origin guard's.
const NotTopLevelSchema = z.strictObject({
  ok: z.literal(false),
  error: z.literal(NOT_TOP_LEVEL.error),
});
const DOCUMENT = {
  response: { ...ERROR_ONLY.response, 403: z.union([GuardRefusalSchema, NotTopLevelSchema]) },
} as const;

/** R6: the Hub routes the guards pass without a token, by exact route url (GET only). */
export const openPaths = (build: HubBuild | null): ReadonlySet<string> =>
  new Set([
    '/',
    '/hub',
    '/hub/',
    BUS_PATH,
    ...(build?.documents.keys() ?? []),
    ...(build?.assets.keys() ?? []),
  ]);

// R4: absent fetch metadata (an old browser, curl) passes; a cross-site, framed or scripted load does not.
const topLevel = (request: FastifyRequest): boolean => {
  const site = request.headers['sec-fetch-site'];
  const dest = request.headers['sec-fetch-dest'];
  const siteOk = site === undefined || site === 'none' || site === 'same-origin';
  return siteOk && (dest === undefined || dest === 'document');
};

const refuseFramed = async (
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | undefined> =>
  topLevel(request) ? undefined : reply.code(403).send(NOT_TOP_LEVEL);

const tokenMeta = (token: string): string => `<meta name="ew-token" content="${token}">`;

/** The address a user types with no path. Open to all, so whoever is no browser is told here what the guards and the router said before. */
const registerRoot = (app: FastifyInstance, token: string): void => {
  app.get(
    '/',
    { schema: { response: { ...ERROR_ONLY.response, 302: RedirectSchema, 404: ApiErrorSchema } } },
    async (request, reply) => {
      if (request.headers.accept?.includes('text/html') === true) {
        // 302: a browser keeps a permanent redirect for good.
        return reply.redirect('/hub/', 302);
      }
      if (!tokenEquals(request.headers['x-apt-token'], token)) {
        return reply.code(401).send(UNAUTHORIZED);
      }
      reply.callNotFound();
      return reply;
    },
  );
};

export const registerDocuments = (
  app: FastifyInstance,
  options: { readonly build: HubBuild | null; readonly token: string },
): void => {
  registerRoot(app, options.token);
  app.get(
    '/hub',
    { schema: { response: { ...ERROR_ONLY.response, 308: RedirectSchema } } },
    async (_request, reply) => reply.redirect('/hub/', 308),
  );
  const build = options.build;
  if (build === null) {
    app.get(
      '/hub/',
      { schema: { response: { ...GUARD_REPLIES, 404: ApiErrorSchema, 500: ApiErrorSchema } } },
      async (_request, reply) => reply.code(404).send(NOT_BUILT),
    );
    return;
  }
  for (const [path, document] of build.documents) {
    const body = `${document.head}${tokenMeta(options.token)}${document.tail}`;
    app.get(path, { schema: DOCUMENT, onRequest: refuseFramed }, async (_request, reply) =>
      reply.headers(DOCUMENT_HEADERS).send(body),
    );
  }
  registerAssets(app, build);
};
