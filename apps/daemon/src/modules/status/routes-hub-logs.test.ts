// @layer module. S15a R12, R13, R17, AC10, AC13, AC17: the logs routes through createServer's guards and inject, over fake day files.
import {
  ApiErrorSchema,
  LogDaysAnswerSchema,
  LogsAnswerSchema,
  parseJson,
} from '@exile-workbench/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { join } from 'node:path';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { logFilesOf, registerHubLogsRoutes, type LogFiles } from './routes-hub-logs.ts';

const PORT = 17862;
const TOKEN = 'd4'.repeat(32);
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const DATA_DIR = join('C:', 'data');

const bodyOf = <T>(res: LightMyRequestResponse, schema: z.ZodType<T>): T => {
  const parsed = parseJson(res.body, schema, 'reply');
  if (!parsed.ok) {
    throw new Error(`reply ${String(res.statusCode)} does not parse: ${res.body}`);
  }
  return parsed.value;
};

// A file system of named files under `<DATA_DIR>/logs` that records every path it is asked for.
const fakeFs = (files: Readonly<Record<string, string>> | null) => {
  const asked: string[] = [];
  const folder = join(DATA_DIR, 'logs');
  const bytesOf = (path: string): Uint8Array => {
    asked.push(path);
    const name = Object.keys(files ?? {}).find((n) => join(folder, n) === path);
    return new TextEncoder().encode(name === undefined ? '' : (files?.[name] ?? ''));
  };
  return {
    asked,
    fs: {
      listNames: async (dir: string) => {
        asked.push(dir);
        return Promise.resolve(files === null ? [] : Object.keys(files));
      },
      fileSize: async (path: string) => Promise.resolve(bytesOf(path).length),
      readRange: async (path: string, start: number, length: number) =>
        Promise.resolve(bytesOf(path).subarray(start, start + length)),
    },
  };
};

const LINE = '{"level":30,"time":7,"msg":"hello"}\n';

describe('logs routes', () => {
  const apps: FastifyInstance[] = [];
  const serve = async (files: LogFiles): Promise<FastifyInstance> => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerHubLogsRoutes(app, { files });
    return app;
  };
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  it('hub/data/logs/days answers 2026-10-31 then 2026-10-30 and skips daemon-x.jsonl and other.txt, and an absent folder answers an empty list', async () => {
    const some = fakeFs({
      'daemon-2026-10-30.jsonl': LINE,
      'daemon-2026-10-31.jsonl': LINE,
      'daemon-x.jsonl': LINE,
      'other.txt': 'x',
    });
    const app = await serve(logFilesOf(some.fs, DATA_DIR));
    const res = await app.inject({ method: 'GET', url: '/hub/data/logs/days', headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res, LogDaysAnswerSchema)).toEqual({
      ok: true,
      days: ['2026-10-31', '2026-10-30'],
    });
    expect(some.asked).toEqual([join(DATA_DIR, 'logs')]);

    const none = await serve(logFilesOf(fakeFs(null).fs, DATA_DIR));
    const empty = await none.inject({ method: 'GET', url: '/hub/data/logs/days', headers: AUTH });
    expect(bodyOf(empty, LogDaysAnswerSchema)).toEqual({ ok: true, days: [] });
  });

  it('hub/data/logs/days takes a limit (TS-MOD-25): limit=1 answers the newest day only, 3650 is the cap and 3651 answers 400 bad_request', async () => {
    const app = await serve(
      logFilesOf(
        fakeFs({ 'daemon-2026-10-30.jsonl': LINE, 'daemon-2026-10-31.jsonl': LINE }).fs,
        DATA_DIR,
      ),
    );
    const get = async (query: string) =>
      app.inject({ method: 'GET', url: `/hub/data/logs/days${query}`, headers: AUTH });

    expect(bodyOf(await get('?limit=1'), LogDaysAnswerSchema)).toEqual({
      ok: true,
      days: ['2026-10-31'],
    });
    expect(bodyOf(await get('?limit=3650'), LogDaysAnswerSchema).days).toHaveLength(2);
    const over = await get('?limit=3651');
    expect(over.statusCode).toBe(400);
    expect(bodyOf(over, ApiErrorSchema).code).toBe('bad_request');
  });

  it('a day with no file answers 404 not_found with details.day, n 0 answers 400 bad_request, and no file answers day null with no lines', async () => {
    const some = fakeFs({
      'daemon-2026-10-30.jsonl': '{"level":30,"time":6,"msg":"older"}\n',
      'daemon-2026-10-31.jsonl': `not json\n${LINE}`,
    });
    const app = await serve(logFilesOf(some.fs, DATA_DIR));
    const get = async (query: string) =>
      app.inject({ method: 'GET', url: `/hub/data/logs/lines${query}`, headers: AUTH });

    const newest = await get('');
    expect(newest.statusCode).toBe(200);
    expect(bodyOf(newest, LogsAnswerSchema)).toEqual({
      ok: true,
      day: '2026-10-31',
      lines: [{ offset: 9, time: 7, level: 'info', module: null, msg: 'hello', rest: '' }],
      scannedBytes: 9 + LINE.length,
      truncated: false,
      unreadable: 1,
    });
    expect(some.asked).toContain(join(DATA_DIR, 'logs', 'daemon-2026-10-31.jsonl'));
    const older = bodyOf(await get('?day=2026-10-30&n=1'), LogsAnswerSchema);
    expect([older.day, older.lines.map((l) => l.msg)]).toEqual(['2026-10-30', ['older']]);

    const missing = await get('?day=2026-01-01');
    expect(missing.statusCode).toBe(404);
    const refusal = bodyOf(missing, ApiErrorSchema);
    expect([refusal.code, refusal.details]).toEqual(['not_found', { day: '2026-01-01' }]);

    const zero = await get('?n=0');
    expect([zero.statusCode, bodyOf(zero, ApiErrorSchema).code]).toEqual([400, 'bad_request']);

    const none = await serve(logFilesOf(fakeFs(null).fs, DATA_DIR));
    const blank = await none.inject({ method: 'GET', url: '/hub/data/logs/lines', headers: AUTH });
    expect(bodyOf(blank, LogsAnswerSchema)).toEqual({
      ok: true,
      day: null,
      lines: [],
      scannedBytes: 0,
      truncated: false,
      unreadable: 0,
    });
  });

  it('both routes answer 401 without the token, and an encoded ../../daemon-token or a NUL in day answers 400 with no read on the port', async () => {
    const ports: string[] = [];
    const app = await serve({
      names: async () => Promise.resolve(['daemon-2026-10-31.jsonl']),
      port: (day) => {
        ports.push(day);
        return {
          size: async () => Promise.resolve(0),
          read: async () => Promise.resolve(new Uint8Array(0)),
        };
      },
    });
    const host = { host: AUTH.host };
    for (const url of ['/hub/data/logs/days', '/hub/data/logs/lines']) {
      const res = await app.inject({ method: 'GET', url, headers: host });
      expect([url, res.statusCode]).toEqual([url, 401]);
    }
    for (const day of ['..%2F..%2Fdaemon-token', '2026-10-31%00', '..%5C..%5Cdaemon-token']) {
      const res = await app.inject({
        method: 'GET',
        url: `/hub/data/logs/lines?day=${day}`,
        headers: AUTH,
      });
      expect([day, res.statusCode, bodyOf(res, ApiErrorSchema).code]).toEqual([
        day,
        400,
        'bad_request',
      ]);
    }
    expect(ports).toEqual([]);
  });
});
