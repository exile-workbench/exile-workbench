// @layer module. A request the router refuses before any handler (a too-long param, a bad URL) is answered as an ApiError and logged without its path.
import { parseApiError, parseJson } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createServer } from './server.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const HEADERS = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const REFUSAL = 'router refused the request';

const LineSchema = z.record(z.string(), z.unknown());
type Line = Readonly<z.infer<typeof LineSchema>>;

const linesOf = (chunks: readonly string[]): readonly Line[] =>
  chunks
    .join('')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => {
      const parsed = parseJson(line, LineSchema, 'LogLine');
      if (!parsed.ok) {
        throw new Error(`not a log line: ${line}`);
      }
      return parsed.value;
    });

describe('router refusals', () => {
  const opened: FastifyInstance[] = [];
  const chunks: string[] = [];
  const open = (): FastifyInstance => {
    const logger = pino({ level: 'info' }, { write: (chunk: string) => chunks.push(chunk) });
    const app = createServer({ port: PORT, token: TOKEN, logger });
    app.get('/trade2/data/:name', () => ({ ok: true }));
    opened.push(app);
    return app;
  };
  afterEach(async () => {
    chunks.length = 0;
    await Promise.all(opened.splice(0).map(async (app) => app.close()));
  });

  it('a param over the router limit answers 414 as an ApiError and logs method, path length and prefix only', async () => {
    const param = 'q'.repeat(300);
    const url = `/trade2/data/${param}?query=abc`;
    const reply = await open().inject({ method: 'GET', url, headers: HEADERS });

    expect(reply.statusCode).toBe(414);
    expect(parseApiError(reply.json()).ok).toBe(true);
    const refusals = linesOf(chunks).filter((line) => line['msg'] === REFUSAL);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({
      level: 40,
      method: 'GET',
      status: 414,
      code: 'FST_ERR_MAX_PARAM_LENGTH',
      pathLength: `/trade2/data/${param}`.length,
      routePrefix: '/trade2/data',
    });
    // No line at all, Fastify's own request lines included, carries the path.
    expect(chunks.join('')).not.toContain(param);
  });

  it('a param at the router limit still reaches its route and logs no refusal', async () => {
    const reply = await open().inject({
      method: 'GET',
      url: `/trade2/data/${'q'.repeat(100)}`,
      headers: HEADERS,
    });

    expect(reply.statusCode).toBe(200);
    expect(linesOf(chunks).some((line) => line['msg'] === REFUSAL)).toBe(false);
  });

  it('a URL the router cannot decode answers 400 as an ApiError and is logged the same way', async () => {
    const reply = await open().inject({
      method: 'GET',
      url: '/trade2/data/%E0%A4%A',
      headers: HEADERS,
    });

    expect(reply.statusCode).toBe(400);
    expect(parseApiError(reply.json()).ok).toBe(true);
    const refusals = linesOf(chunks).filter((line) => line['msg'] === REFUSAL);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({
      method: 'GET',
      status: 400,
      code: 'FST_ERR_BAD_URL',
      routePrefix: '/trade2/data',
    });
    expect(chunks.join('')).not.toContain('%E0%A4%A');
  });

  it.each([
    ['an unregistered first segment, however short', '/Seller%230042/x/%E0%A4%A', '/*'],
    ['an unregistered second segment', '/trade2/Seller%230042/%E0%A4%A', '/trade2'],
  ])('%s is logged as no more than the registered prefix', async (_what, url, prefix) => {
    const reply = await open().inject({ method: 'GET', url, headers: HEADERS });

    expect(reply.statusCode).toBe(400);
    const refusals = linesOf(chunks).filter((line) => line['msg'] === REFUSAL);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ routePrefix: prefix });
    expect(chunks.join('')).not.toContain('Seller');
  });
});
