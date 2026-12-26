// @layer module. S48 R7, R9, R22, D-S48-11 / AC4, AC14, AC16: the issued context over a real Fastify instance and fake parts: routes held to the prefix and schemas, every throw logged with the plugin's name, public writes counted, the switch-off.
import type { Archive } from '@exile-workbench/store';
import type { JobSpec } from '@exile-workbench/workers';
import { POB_COMMANDS } from '@exile-workbench/pob';
import type { RouteOptions } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CONTEXT_CLOSED } from './plugin-context-guard.ts';
import { tickJob, world } from './plugin-context.testing.ts';

const recordOf = (): Parameters<Archive['append']>[0] => ({
  v: 1,
  id: 'r-1',
  ts: 0,
  durationMs: 0,
  game: 'poe2',
  kind: 'search',
  identity: 'own',
  priority: 'background',
  origin: 'plugin',
  league: null,
  queryId: null,
  parentId: null,
  chunk: null,
  method: 'GET',
  url: 'https://example.invalid/x',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body: null,
  bodyBase64: null,
  bodyBytes: 0,
  outcome: 'ok',
});

const route = (url: string, extra: Partial<RouteOptions> = {}): RouteOptions => ({
  method: 'GET',
  url,
  schema: {
    params: z.strictObject({}),
    querystring: z.strictObject({}),
    response: { 200: z.strictObject({ ok: z.literal(true) }) },
  },
  handler: async () => Promise.resolve({ ok: true }),
  ...extra,
});

const tickSpec = (): JobSpec => tickJob(async () => Promise.reject(new Error('tick boom')));

describe('plugin context', () => {
  it('a route outside the prefix and a route without a schema each throw at registration, and a route inside answers', async () => {
    const { app, issued } = world();
    const { routes } = issued.ctx;
    const bare = { params: {}, querystring: {}, response: { 200: {} } };
    const noBody = {
      params: z.strictObject({}),
      querystring: z.strictObject({}),
      response: { 200: z.null() },
    };

    expect(() => {
      routes.route(route('/v1/plugins/other/x'));
    }).toThrow('route /v1/plugins/other/x outside /v1/plugins/acme/');
    expect(() => {
      routes.route(route('/v1/status'));
    }).toThrow('outside');
    expect(() => {
      routes.route(route('/v1/plugins/acme/x', { schema: { response: { 200: z.null() } } }));
    }).toThrow('without a params schema');
    expect(() => {
      routes.route(route('/v1/plugins/acme/x', { method: 'POST', schema: noBody }));
    }).toThrow('without a body schema');
    expect(() => {
      routes.route(route('/v1/plugins/acme/x', { schema: bare }));
    }).toThrow('not zod');

    routes.route(route('/v1/plugins/acme/ok'));
    routes.route(route('/hub/data/plugin-acme/ok'));
    const answer = await app.inject({ method: 'GET', url: '/v1/plugins/acme/ok' });
    expect([answer.statusCode, answer.json()]).toEqual([200, { ok: true }]);
    await app.close();
  });

  it('a throwing job tick, bus listener and route are logged with the plugin name and the plugin stays ready', async () => {
    const { app, issued, named, defined, listeners, failed } = world();
    const { ctx } = issued;
    ctx.routes.route(
      route('/v1/plugins/acme/boom', {
        handler: async () => Promise.reject(new Error('route boom')),
      }),
    );
    expect(() => ctx.jobs.define(tickSpec())).toThrow('recorded');
    ctx.bus.subscribe(() => {
      throw new Error('listener boom');
    });
    const wrapped = defined[0];

    const answer = await app.inject({ method: 'GET', url: '/v1/plugins/acme/boom' });
    const tick =
      wrapped === undefined || wrapped.kind === 'child'
        ? Promise.resolve(null)
        : wrapped.tick(new AbortController().signal);
    await expect(tick).rejects.toThrow('tick boom');
    listeners[0]?.({ type: 'event', seq: 1, at: 0, kind: 'plugin.acme.x', data: {} });

    expect(answer.statusCode).toBe(500);
    expect(named('plugin.route-failed').map((l) => l['plugin'])).toEqual(['acme']);
    expect(named('plugin.job-tick-failed').map((l) => [l['plugin'], l['job']])).toEqual([
      ['acme', 'tick'],
    ]);
    expect(named('plugin.bus-listener-failed').map((l) => l['plugin'])).toEqual(['acme']);
    expect(failed).toEqual([]);
    await app.close();
  });

  it('meta.put and archive.append land and are counted and logged with the plugin name', async () => {
    const { issued, named, stored } = world();

    issued.ctx.store.meta.put('acme:last', '1');
    const appended = await issued.ctx.store.archive.append(
      recordOf(),
      new AbortController().signal,
    );

    expect(stored).toEqual({ meta: ['acme:last=1'], archive: 1 });
    expect(appended.ok).toBe(true);
    expect(issued.writes()).toBe(2);
    expect(named('plugin.store-write').map((l) => [l['plugin'], l['member'], l['table']])).toEqual([
      ['acme', 'meta.put', 'meta'],
      ['acme', 'archive.append', 'trade'],
    ]);
  });

  it('after the register window a route is refused with no throw and one log line; switched off, every member refuses', () => {
    const { app, issued, named } = world();
    issued.endWindow();

    issued.ctx.routes.route(route('/v1/plugins/acme/late'));
    issued.ctx.routes.route(route('/v1/plugins/acme/later'));

    expect(app.hasRoute({ method: 'GET', url: '/v1/plugins/acme/late' })).toBe(false);
    expect(named('plugin.context-closed')).toHaveLength(1);
    issued.ctx.store.meta.put('still', 'open');
    issued.switchOff();
    expect(() => {
      issued.ctx.store.meta.put('k', 'v');
    }).toThrow(CONTEXT_CLOSED);
    expect(() => issued.ctx.pluginStore.all('SELECT 1', [])).toThrow(CONTEXT_CLOSED);
    expect(named('plugin.context-closed')).toHaveLength(1);
  });

  it('a declared family reaches the bank and a repeated one fails the plugin', () => {
    const { issued, failed, families } = world();
    const window = { rule: '', max: 2, periodMs: 10_000, timeoutMs: 1000 };

    issued.ctx.trade.family({ name: 'feed', window });
    expect(() => {
      issued.ctx.trade.family({ name: 'feed', window });
    }).toThrow('trade family: name repeated');
    issued.endWindow();
    expect(() => {
      issued.ctx.trade.family({ name: 'late', window });
    }).toThrow('trade family: after the register window');

    expect(families.seedWindowsFor('plugin.acme.feed')).toEqual([window]);
    expect(families.has('plugin.acme.late')).toBe(false);
    expect(failed).toEqual([
      'trade family: name repeated',
      'trade family: after the register window',
    ]);
  });

  it('a command joins the list as <plugin>_<name> and runs, and a clash, a name the contract refuses or a command registered after the register window fails the plugin', async () => {
    const { issued, failed, commands, named } = world();
    const input = z.strictObject({ count: z.int() });
    const run = async ({ count }: { count: number }) =>
      count < 0
        ? Promise.reject(new Error('command boom'))
        : Promise.resolve({ text: `counted ${String(count)}`, data: { count } });

    issued.ctx.agent.command({ name: 'count', input, run });
    const added = commands.added('acme_count');
    const answered = await added?.run({ count: 2 }, new AbortController().signal);
    const misfit = await added?.run({ count: 'x' }, new AbortController().signal);
    const thrown = added?.run({ count: -1 }, new AbortController().signal);
    await expect(thrown).rejects.toThrow('command boom');
    expect(() => {
      issued.ctx.agent.command({ name: 'count', input, run });
    }).toThrow('agent command: name clash');
    for (const odd of ['Scan', 'a.b', 'a_b', '', 'x'.repeat(60)]) {
      expect(() => {
        issued.ctx.agent.command({ name: odd, input, run });
      }).toThrow('agent command: name not a command name');
    }
    issued.endWindow();
    expect(() => {
      issued.ctx.agent.command({ name: 'late', input, run });
    }).toThrow('agent command: after the register window');

    expect(commands.listed().map((c) => c.name)).toEqual([
      ...POB_COMMANDS.map((c) => c.name),
      'acme_count',
    ]);
    expect(answered).toEqual({ ok: true, text: 'counted 2', data: { count: 2 } });
    expect(misfit).toMatchObject({ ok: false, code: 'bad-arguments' });
    expect(named('plugin.command-failed').map((l) => [l['plugin'], l['command']])).toEqual([
      ['acme', 'acme_count'],
    ]);
    expect(failed).toEqual([
      'agent command: name clash',
      ...Array.from({ length: 5 }, () => 'agent command: name not a command name'),
      'agent command: after the register window',
    ]);
  });

  it('a command of a plugin that failed or was switched off answers off and runs nothing', async () => {
    const run = vi.fn(async () => Promise.resolve({ text: 'ran', data: null }));
    const answerAfter = async (end: (issued: ReturnType<typeof world>['issued']) => void) => {
      const { issued, commands } = world();
      issued.ctx.agent.command({ name: 'count', input: z.strictObject({}), run });
      issued.endWindow();
      end(issued);
      return commands.added('acme_count')?.run({}, new AbortController().signal);
    };

    const afterFail = await answerAfter((issued) => {
      issued.ctx.status.fail(new Error('gave up'));
    });
    const afterOff = await answerAfter((issued) => {
      issued.switchOff();
    });

    expect([afterFail, afterOff]).toMatchObject([
      { ok: false, code: 'off' },
      { ok: false, code: 'off' },
    ]);
    expect(run).not.toHaveBeenCalled();
  });
});
