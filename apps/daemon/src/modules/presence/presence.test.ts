// @layer module. The presence module (S1 R21, AC21): the age of a report on the monotonic clock, the out-of-order window, reportedAtMs from the daemon wall clock, the strict body, and each answer by its strict schema (R27).
import {
  GamePresenceAnswerSchema,
  GamePresenceRefusalSchema,
  parseJson,
} from '@exile-workbench/contracts';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, GameView } from '../../define-module.ts';
import { presenceModule } from './index.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const DAEMON_NOW_MS = 1_800_000_000_000;
const HOUR_MS = 3_600_000;

type FakeClock = Clock & { advance: (ms: number) => void };

// Both clocks move together: wall from DAEMON_NOW_MS, monotonic from 0.
const fakeClock = (): FakeClock => {
  let elapsed = 0;
  return {
    nowMs: () => DAEMON_NOW_MS + elapsed,
    monoMs: () => elapsed,
    sleep: async () => Promise.resolve(),
    setTimer: () => () => undefined,
    random: () => 0,
    runId: () => '0'.repeat(32),
    advance: (ms) => {
      elapsed += ms;
    },
  };
};

const startPresence = async (
  clock: Clock,
): Promise<{ app: FastifyInstance; game: () => GameView }> => {
  const app = useZodProvider(fastify());
  const unused = (): never => {
    throw new Error('not used');
  };
  const ctx: BaseContext = {
    name: 'presence',
    routes: app,
    logger: pino({ level: 'silent' }),
    clock,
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
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: { fail: () => undefined, off: () => undefined },
    daemon: {
      view: () => {
        throw new Error('not used');
      },
      stop: () => undefined,
    },
    peers: {
      game: () => ({ running: null, reportedAtMs: null }),
      recordViolation: () => undefined,
      bankStatus: () => null,
    },
  };
  const started = await presenceModule.start(ctx, {});
  const game = started.provides?.game;
  if (game === undefined) {
    throw new Error('presence provides no game');
  }
  return { app, game };
};

// Every answer parses with its strict contract (R27): GamePresenceAnswer on 200, GamePresenceRefusal on 400.
const post = async (app: FastifyInstance, payload: Record<string, unknown>): Promise<number> => {
  const answer = await app.inject({ method: 'POST', url: '/game/presence', payload });
  const parsed =
    answer.statusCode === 200
      ? parseJson(answer.body, GamePresenceAnswerSchema, 'GamePresenceAnswer')
      : parseJson(answer.body, GamePresenceRefusalSchema, 'GamePresenceRefusal');
  expect(parsed.ok, answer.body).toBe(true);
  return answer.statusCode;
};

describe('presence', () => {
  it('running is null past 180000 ms and set at 179999, an atMs 1 lower is dropped at 59999 ms and accepted at 60000 ms, reportedAtMs is the daemon wall clock for an atMs 1 h off, and running "true" is 400', async () => {
    const clock = fakeClock();
    const { app, game } = await startPresence(clock);

    // No report yet: unknown.
    expect(game()).toEqual<GameView>({ running: null, reportedAtMs: null });

    // The reporter's clock is 1 h behind: reportedAtMs is still the daemon's wall clock.
    const firstAtMs = DAEMON_NOW_MS - HOUR_MS;
    expect(await post(app, { running: true, atMs: firstAtMs, game: 'poe2' })).toBe(200);
    const first: GameView = { running: true, reportedAtMs: DAEMON_NOW_MS, game: 'poe2' };
    expect(game()).toEqual(first);

    // 59999 ms later an atMs 1 lower is an older POST arriving late: dropped, still 200.
    clock.advance(59_999);
    expect(await post(app, { running: false, atMs: firstAtMs - 1 })).toBe(200);
    expect(game()).toEqual(first);

    // At 60000 ms the same atMs is accepted (the reporter's clock moved back).
    clock.advance(1);
    expect(await post(app, { running: false, atMs: firstAtMs - 1 })).toBe(200);
    const second: GameView = { running: false, reportedAtMs: DAEMON_NOW_MS + 60_000 };
    expect(game()).toEqual(second);

    // Age on the monotonic clock: set at 179999 and 180000 ms, null only when older (180001).
    clock.advance(179_999);
    expect(game()).toEqual(second);
    clock.advance(1);
    expect(game()).toEqual(second);
    clock.advance(1);
    expect(game().running).toBeNull();

    // A string running is not a GamePresenceReport.
    expect(await post(app, { running: 'true', atMs: firstAtMs })).toBe(400);
    expect(game().running).toBeNull();
    await app.close();
  });

  it('a fresh report after the stale window is accepted whatever its atMs', async () => {
    const clock = fakeClock();
    const { app, game } = await startPresence(clock);
    expect(await post(app, { running: true, atMs: 5000 })).toBe(200);
    clock.advance(200_000);
    expect(await post(app, { running: true, atMs: 4000 })).toBe(200);
    expect(game()).toEqual<GameView>({ running: true, reportedAtMs: DAEMON_NOW_MS + 200_000 });
    await app.close();
  });
});
