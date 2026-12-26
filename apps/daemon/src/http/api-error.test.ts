// @layer module. TS-MOD-24: every error reply of createServer is the one ApiError, never a stack and never the raw Error.
import { ApiErrorSchema, parseApiError } from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';

import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RouteRefusal } from './api-error.ts';
import { createServer } from './server.ts';

const bodyOf = (response: { json: () => unknown }): unknown => response.json();
// The code of an ApiError body, or a marker when the body is no ApiError.
const codeOf = (response: { json: () => unknown }): string => {
  const parsed = parseApiError(bodyOf(response));
  return parsed.ok ? parsed.value.code : 'not an ApiError';
};

const PORT = 17861;
const TOKEN = 'b2'.repeat(32);
const HEADERS = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;

describe('error replies', () => {
  const opened: FastifyInstance[] = [];
  const open = (): FastifyInstance => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    app.get('/boom', { schema: { response: { 500: ApiErrorSchema } } }, () => {
      throw new Error('secret detail at C:\\Users\\someone\\x.ts:1');
    });
    app.get('/leak', { schema: { response: { 500: ApiErrorSchema } } }, (_request, reply) =>
      reply
        .code(500)
        .send({ code: 'internal_error', message: 'x', stack: 'Error: x\n    at y (z.ts:1:1)' }),
    );
    app
      .withTypeProvider<ZodTypeProvider>()
      .post(
        '/body',
        { schema: { body: z.strictObject({ n: z.int() }), response: { 200: z.unknown() } } },
        () => ({ ok: true }),
      );
    opened.push(app);
    return app;
  };
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (app) => app.close()));
  });

  it('a thrown Error answers a fixed 500 ApiError that holds neither its message nor a stack', async () => {
    const reply = await open().inject({ method: 'GET', url: '/boom', headers: HEADERS });

    expect(reply.statusCode).toBe(500);
    expect(codeOf(reply)).toBe('internal_error');
    expect(reply.body).not.toMatch(/secret|stack|Users|\bat /);
  });

  it('a 500 body carrying a stack fails the response schema and the caller still gets a minimal ApiError', async () => {
    const reply = await open().inject({ method: 'GET', url: '/leak', headers: HEADERS });

    expect(reply.statusCode).toBe(500);
    expect(codeOf(reply)).toBe('internal_error');
    expect(reply.body).not.toMatch(/stack|z\.ts/);
  });

  it('a body the schema refuses is a 400 bad_request and an unknown route a 404 not_found', async () => {
    const app = open();
    const bad = await app.inject({
      method: 'POST',
      url: '/body',
      headers: HEADERS,
      payload: { n: 'x' },
    });
    const missing = await app.inject({ method: 'GET', url: '/nowhere', headers: HEADERS });

    expect([bad.statusCode, codeOf(bad)]).toEqual([400, 'bad_request']);
    expect([missing.statusCode, codeOf(missing)]).toEqual([404, 'not_found']);
  });

  it('a thrown RouteRefusal of 409 answers code conflict, message the job cannot do that now and its details, a RouteRefusal of 404 answers not_found with details.job, a details value holding a stack key answers the minimal 500, and a plain 409 error without details answers conflict with no details', async () => {
    const app = open();
    const throwing = (path: string, error: Error): void => {
      app.get(path, () => {
        throw error;
      });
    };
    throwing(
      '/busy',
      new RouteRefusal({ statusCode: 409, details: { job: 'backup', reason: 'job.running' } }),
    );
    throwing('/unknown-job', new RouteRefusal({ statusCode: 404, details: { job: 'nope' } }));
    throwing('/stacked', new RouteRefusal({ statusCode: 409, details: { stack: 'at x (y:1)' } }));
    throwing(
      '/plain',
      Object.assign(new Error('raw text'), { statusCode: 409, details: { job: 'x' } }),
    );
    const send = async (url: string): Promise<{ status: number; body: unknown }> => {
      const reply = await app.inject({ method: 'GET', url, headers: HEADERS });
      const parsed = parseApiError(bodyOf(reply));
      return { status: reply.statusCode, body: parsed.ok ? parsed.value : 'not an ApiError' };
    };

    expect(await send('/busy')).toEqual({
      status: 409,
      body: {
        code: 'conflict',
        message: 'the job cannot do that now',
        details: { job: 'backup', reason: 'job.running' },
      },
    });
    expect(await send('/unknown-job')).toEqual({
      status: 404,
      body: { code: 'not_found', message: 'no such route', details: { job: 'nope' } },
    });
    expect(await send('/stacked')).toEqual({
      status: 500,
      body: { code: 'internal_error', message: 'the daemon failed to answer' },
    });
    expect(await send('/plain')).toEqual({
      status: 409,
      body: { code: 'conflict', message: 'the job cannot do that now' },
    });
  });
});
