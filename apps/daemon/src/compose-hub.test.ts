// @layer module. S14 R18, R8, D-S14-12: an open /bus socket is no request in flight for the stop's drain and the hub's stop closes it 1001 before the store closes; a Hub screen registered after the register loop throws.
import type { HubScreen } from '@exile-workbench/contracts';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { z } from 'zod';
import { createClock, type Clock } from './adapters/clock.ts';
import { createBus } from './bus.ts';
import { createLife } from './compose-life.ts';
import { defineModule, type BaseContext } from './define-module.ts';
import { createServer } from './http/server.ts';
import { registerModules } from './modules.ts';
import { registerBusRoute } from './modules/hub/index.ts';
import { createScreenRegistry, type HubContext } from './screens-registry.ts';
import { testSettingsReader } from './settings-file.testing.ts';
import { installTraffic } from './start/traffic.ts';

const TOKEN = '9d'.repeat(32);

const unused = (): never => {
  throw new Error('not used');
};

const realTimers: Pick<Clock, 'setTimer' | 'sleep'> = createClock();

type FakeTimers = Pick<Clock, 'setTimer' | 'sleep'> & { readonly advanceTo: (ms: number) => void };

// One fake clock for the life, the drain, the hub's bus route and the store close: timers fire when the test advances to their end.
const fakeTimers = (): FakeTimers => {
  const state = { now: 0 };
  const timers = new Set<{ at: number; fn: () => void }>();
  const setTimer = (ms: number, fn: () => void): (() => void) => {
    const timer = { at: state.now + ms, fn };
    timers.add(timer);
    return () => {
      timers.delete(timer);
    };
  };
  return {
    setTimer,
    sleep: async (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        const cancel = setTimer(ms, resolve);
        signal?.addEventListener('abort', () => {
          cancel();
          reject(new Error('aborted'));
        });
      }),
    advanceTo: (ms) => {
      state.now = ms;
      for (const timer of [...timers].toSorted((a, b) => a.at - b.at)) {
        if (timer.at <= ms && timers.delete(timer)) {
          timer.fn();
        }
      }
    },
  };
};

// A few real turns for socket IO; the fake clock does not move meanwhile.
const turns = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await realTimers.sleep(0);
  }
};

// The store close's assumed duration: its queued writes and meta flush (S5 R18). AC21 is the healthy path: it holds
// while the hub's 1000 ms socket bound plus this stays under 1500 ms; S7 R8's closer bounds are the ceiling past it.
const STORE_CLOSE_MS = 400;

describe('hub stop on a fake clock (S14 AC21, unscaled)', () => {
  it('a socket that never answers its 1001 close, then the server and a 400 ms store close: exit 0 by fake time 1500 ms', async () => {
    const clock = fakeTimers();
    const life = createLife({ stdout: () => undefined, stderr: () => undefined }, clock.sleep);
    const logger = pino({ level: 'silent' });
    const app = createServer({
      port: 0,
      token: TOKEN,
      logger,
      open: (method, url) => method === 'GET' && url === '/bus',
    });
    life.attach({ traffic: installTraffic(app, life.isStopping, clock.sleep) });
    const closed: string[] = [];
    const storeClose = { started: false };
    life.push({
      what: 'store',
      close: async () => {
        storeClose.started = true;
        await clock.sleep(STORE_CLOSE_MS);
        closed.push('store');
      },
    });
    life.push({ what: 'server', close: async () => app.close() });
    const { closeAll } = registerBusRoute(app, {
      bus: createBus({ nowMs: () => 0, log: logger }),
      token: TOKEN,
      view: () => ({ version: '0.1.0', revision: 'abc' }),
      clock,
    });
    life.push({ what: 'module hub', close: closeAll });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/bus`);
    const hello = new Promise<void>((resolve) => {
      socket.once('message', () => {
        resolve();
      });
    });
    await new Promise<void>((resolve) => {
      socket.once('open', () => {
        resolve();
      });
    });
    socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    await hello;
    // The client reads nothing more: the hub's 1001 close is never answered.
    socket.pause();

    life.stop('shutdown');
    await turns();
    clock.advanceTo(1000);
    // The server's close is real IO: the store close has started once it is done (bounded poll).
    for (let i = 0; i < 100 && !storeClose.started; i += 1) {
      await realTimers.sleep(0);
    }
    expect(storeClose.started).toBe(true);
    expect(closed).toEqual([]);
    clock.advanceTo(1500);

    expect(await life.exited).toBe(0);
    expect(closed).toEqual(['store']);
    socket.terminate();
  });
});

describe('hub stop', () => {
  it('an open /bus socket is not counted in the drain and the hub stop closes it 1001 before the store closes', async () => {
    const order: string[] = [];
    const sleeps: number[] = [];
    // A sleep that never ends on its own: a closer's bound (S7 R8) is cancelled once the closer settles.
    const life = createLife(
      { stdout: () => undefined, stderr: () => undefined },
      async (ms, signal) => {
        sleeps.push(ms);
        return new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        });
      },
    );
    const logger = pino({ level: 'silent' });
    const app = createServer({
      port: 0,
      token: TOKEN,
      logger,
      open: (method, url) => method === 'GET' && url === '/bus',
    });
    life.attach({ traffic: installTraffic(app, life.isStopping, realTimers.sleep) });
    life.push({
      what: 'store',
      close: async () => {
        order.push('store');
        return Promise.resolve();
      },
    });
    // The real root's order: the server is pushed before the modules register, so it closes after them.
    life.push({ what: 'server', close: async () => app.close() });
    const { closeAll } = registerBusRoute(app, {
      bus: createBus({ nowMs: () => 0, log: logger }),
      token: TOKEN,
      view: () => ({ version: '0.1.0', revision: 'abc' }),
      clock: realTimers,
    });
    life.push({
      what: 'module hub',
      close: async () => {
        await closeAll();
        order.push('hub');
      },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/bus`);
    const closed = new Promise<{ code: number; reason: string }>((resolve) => {
      socket.on('close', (code, reason) => {
        order.push('socket');
        resolve({ code, reason: reason.toString('utf8') });
      });
    });
    const hello = new Promise<void>((resolve) => {
      socket.once('message', () => {
        resolve();
      });
    });
    await new Promise<void>((resolve) => {
      socket.once('open', () => {
        resolve();
      });
    });
    socket.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    await hello;

    life.stop('shutdown');
    expect(await life.exited).toBe(0);
    expect(await closed).toEqual({ code: 1001, reason: 'daemon stopping' });
    // The drain found nothing in flight: it never armed its 5000 ms bound; only the three closers' 10000 ms bounds and
    // the 20000 ms budget they share ran.
    expect(sleeps).toEqual([10_000, 20_000, 10_000, 10_000]);
    expect(order.indexOf('hub')).toBeLessThan(order.indexOf('store'));
    expect(order).toContain('socket');
  });
});

const lateScreen = (): HubScreen => ({
  id: 'late',
  section: 'run',
  title: 'Late',
  games: ['poe2'],
  noData: {},
});

describe('hub registry', () => {
  it('a module calling ctx.hub.screen after the root closed the list throws', async () => {
    const held: { hub: HubContext | null } = { hub: null };
    const early = defineModule({
      name: 'early',
      dependsOn: [],
      optional: false,
      settings: z.strictObject({}),
      register: async (ctx) => {
        ctx.hub.screen({ ...lateScreen(), id: 'early' });
        held.hub = ctx.hub;
        return Promise.resolve({});
      },
    });
    const registry = createScreenRegistry();
    const base: Omit<BaseContext, 'peers' | 'status' | 'jobs' | 'hub' | 'bus'> = {
      name: 'early',
      routes: createServer({ port: 17872, token: TOKEN, logger: pino({ level: 'silent' }) }),
      logger: pino({ level: 'silent' }),
      clock: {
        nowMs: () => 0,
        monoMs: () => 0,
        ...realTimers,
        random: () => 0,
        runId: () => 'run',
      },
      store: {
        meta: { get: unused, put: unused, putDurable: unused },
        archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
        ninja: { insertPass: unused, newest: unused, payloadOf: unused },
        pricing: {
          recordAsk: unused,
          cachedAnswer: unused,
          checksByIds: unused,
          recordMarketWatchRun: unused,
        },
        health: unused,
        marketWatch: { queueView: unused, defer: unused, passTail: unused },
        liquidity: {
          view: unused,
          progress: unused,
          learn: unused,
          consume: unused,
          rebuild: unused,
        },
        reads: { run: unused },
        jobs: {
          insertRun: unused,
          newestRuns: unused,
          newestChanged: unused,
          runsPage: unused,
          getState: unused,
          putState: unused,
        },
        shopWatch: {
          recordPoll: unused,
          newestPolls: unused,
          listings: unused,
          newestAsks: unused,
          judgeInputs: unused,
        },
        salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
      },
      trade: {
        transports: [],
        session: null,
        ownError: null,
        ninja: null,
      },
      gameData: { ok: false, error: 'not built' },
      poe2League: () => null,
      ownAccounts: () => [],
      dataDir: 'ew-test-data',
      binDir: 'ew-test-bin',
      hubBuild: { ok: false, error: 'no Hub build in this test' },
      hubHost: null,
      settingsFile: testSettingsReader(),
      daemon: { view: unused, stop: () => undefined },
    };
    const registered = await registerModules({
      modules: [early],
      rows: [{ name: 'early', state: 'starting', error: null }],
      contextFor: () => base,
      settingsFor: () => ({}),
      onStop: () => undefined,
      hub: { registry, bus: createBus({ nowMs: () => 0, log: pino({ level: 'silent' }) }) },
    });

    // S48 D-S48-8: the root closes the list after the plugin step, not registerModules.
    registry.close();

    expect(registered.ok).toBe(true);
    expect(registry.screens().map((s) => s.id)).toEqual(['early']);
    expect(() => held.hub?.screen(lateScreen())).toThrow(/after the register loop/u);
    expect(registry.screens()).toHaveLength(1);
  });
});
