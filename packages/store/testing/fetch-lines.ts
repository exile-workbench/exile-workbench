// Test helper (S26 fix round W4): one recorded fetch line per game, and clocks whose short timers fire on a real macrotask, for the rebuild tests over temp data folders.
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, QueryIdSchema, type Game } from '@exile-workbench/contracts';
import type { TradeArchiveRecord } from '../src/archive/types.ts';
import type { StoreClocks } from '../src/deps.ts';
import { realMacrotask } from './real-macrotask.ts';

const FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
// Timers this long (the store's 30000 ms size refresh) never fire: the tests end long before.
const HELD_TIMER_MS = 1000;

const LINE_OF = {
  poe1: { league: 'Mercenaries', path: 'trade' },
  poe2: { league: 'Rise of the Abyssal', path: 'trade2' },
} as const satisfies Readonly<Record<Game, { readonly league: string; readonly path: string }>>;

const WrapperSchema = z.looseObject({ body: z.string() });
const BodySchema = z.looseObject({ result: z.array(z.unknown()) });

/** The recorded fetch answer (10 entries) cut to its first `rows` entries. */
const fetchBody = (rows: number): string => {
  const wrapper = parseJson(readFixture(FIXTURE), WrapperSchema, 'fetch-securable wrapper');
  const body = wrapper.ok ? parseJson(wrapper.value.body, BodySchema, 'Trade2FetchAnswer') : null;
  if (body?.ok !== true) {
    throw new Error('the fixture answer does not parse');
  }
  return JSON.stringify({ ...body.value, result: body.value.result.slice(0, rows) });
};

/** A fetch line whose answer holds the recorded fixture's first `rows` entries. */
export const fetchRecord = (line: {
  readonly id: string;
  readonly game: Game;
  readonly rows: number;
  readonly ts: number;
}): TradeArchiveRecord => {
  const { league, path } = LINE_OF[line.game];
  const body = fetchBody(line.rows);
  return {
    v: 1,
    id: line.id,
    ts: line.ts,
    durationMs: 120,
    game: line.game,
    kind: 'fetch',
    identity: 'identity-1',
    priority: 'click',
    origin: 'test',
    league: LeagueIdSchema.parse(league),
    queryId: QueryIdSchema.parse('q-rebuild'),
    parentId: null,
    chunk: { index: 0, of: 1 },
    method: 'GET',
    url: `https://example.invalid/api/${path}/fetch/x`,
    requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
    requestBody: null,
    status: 200,
    responseHeaders: {},
    body,
    bodyBase64: null,
    bodyBytes: Buffer.byteLength(body, 'utf8'),
    outcome: 'ok',
  };
};

/** Wall time is fixed, monotonic time moves only when a timer is set, short timers fire on the next macrotask. */
export const shortTimerClocks = (wallMs: number): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => wallMs,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      const timer = { live: true };
      state.now += ms;
      onMacrotask(() => {
        if (timer.live) {
          fn();
        }
      });
      return () => {
        timer.live = false;
      };
    },
  };
};
