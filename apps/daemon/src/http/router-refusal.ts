// The router's own refusals (a too-long param, an undecodable URL): answered as an ApiError and logged without the path.
// They run in find-my-way before Fastify builds a request, so no hook, no handler and no request log line sees them.
import type { FastifyBaseLogger } from 'fastify';
import { apiErrorFor } from './api-error.ts';

// The parts of Node's raw request and response a refusal reads and writes.
type RawRequest = { readonly method?: string | undefined; readonly url?: string | undefined };
type RawResponse = {
  readonly writeHead: (
    status: number,
    headers: Readonly<Record<string, string | number>>,
  ) => unknown;
  readonly end: (text: string) => unknown;
};
type Refusal = (path: string, req: RawRequest, res: RawResponse) => void;

export type RouterRefusals = {
  /** Records the static prefix of a registered route (the onRoute hook): only those are ever logged. */
  readonly learn: (url: string) => void;
  readonly onBadUrl: Refusal;
  readonly onMaxParamLength: Refusal;
};

const PREFIX_SEGMENTS = 2;
const BAD_URL = 400;
const URI_TOO_LONG = 414;

const segmentsOf = (path: string): readonly string[] =>
  path.split('/').filter((segment) => segment !== '');

const pathOf = (url: string | undefined): string => (url ?? '').split('?', 1)[0] ?? '';

/** The answer and the warn line of one refusal; the line names the route prefix, never the path. */
export const createRouterRefusals = (logger: FastifyBaseLogger): RouterRefusals => {
  const known = new Set<string>();
  const learn = (url: string): void => {
    const segments = segmentsOf(url);
    const end = segments.findIndex((segment) => segment.startsWith(':') || segment.includes('*'));
    const fixed = (end === -1 ? segments : segments.slice(0, end)).slice(0, PREFIX_SEGMENTS);
    fixed.forEach((_segment, i) => known.add(`/${fixed.slice(0, i + 1).join('/')}`));
  };
  // The longest registered prefix the path starts with, else '/*'.
  const prefixOf = (path: string): string => {
    const segments = segmentsOf(path);
    for (let depth = PREFIX_SEGMENTS; depth > 0; depth -= 1) {
      const prefix = `/${segments.slice(0, depth).join('/')}`;
      if (segments.length >= depth && known.has(prefix)) {
        return prefix;
      }
    }
    return '/*';
  };
  const refuse =
    (status: number, code: string): Refusal =>
    (_path, req, res) => {
      const answer = apiErrorFor({ statusCode: status });
      const text = JSON.stringify(answer.body);
      res.writeHead(answer.status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(text),
      });
      res.end(text);
      const path = pathOf(req.url);
      logger.warn(
        {
          method: req.method,
          status: answer.status,
          code,
          pathLength: path.length,
          routePrefix: prefixOf(path),
        },
        'router refused the request',
      );
    };
  return {
    learn,
    onBadUrl: refuse(BAD_URL, 'FST_ERR_BAD_URL'),
    onMaxParamLength: refuse(URI_TOO_LONG, 'FST_ERR_MAX_PARAM_LENGTH'),
  };
};
