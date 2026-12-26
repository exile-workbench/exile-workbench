// @layer module. S23 W1 (S21 R13 for PoE1): the price module as registered publishes a PoE1 run's progress frame on the
// Hub bus under the ask's `x-ew-ask` id, as it does for PoE2.
import { PRICE_PROGRESS_KIND, type JsonObject } from '@exile-workbench/contracts';
import { SEND_ABORT, type ClientError, type TradeClientOf } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { testHubParts } from '../../hub-bus.testing.ts';
import { countingTrade2, memoryStore } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { poe1Context } from './poe1-ask.testing.ts';

const NOW_MS = 1_800_000_000_000;
const ASK_ID = 'a'.repeat(16);
const STOPPED: ClientError = {
  kind: 'transport',
  cause: 'aborted',
  status: null,
  detail: 'aborted in flight',
  retryAfterMs: null,
} as const;

const unused = (): never => {
  throw new Error('not used');
};

type Frame = { readonly kind: string; readonly data: JsonObject };

/** The price module's context over one PoE1 client, its telemetry frames kept in `frames`. */
const contextOf = (poe1: TradeClientOf<'poe1'>, frames: Frame[]) => {
  const hub = testHubParts('price');
  return poe1Context(poe1, memoryStore({ readFails: false, nowMs: NOW_MS }), {
    ...hub,
    bus: {
      ...hub.bus,
      telemetry: (kind, data) => {
        frames.push({ kind, data });
      },
    },
  });
};

const ASK = {
  method: 'POST',
  url: '/price',
  headers: { 'content-type': 'application/json', 'x-ew-ask': ASK_ID },
  payload: JSON.stringify({ game: 'poe1', itemText: 'Rarity: Rare', unit: 'chaos' }),
} as const;

describe('price module poe1 progress', () => {
  it('a PoE1 ask with an x-ew-ask id publishes a price.progress frame for that id on the Hub bus', async () => {
    const frames: Frame[] = [];
    const ctx = contextOf(
      { ...countingTrade2().client, leagues: unused, stashTabs: unused },
      frames,
    );
    await priceModule.start(ctx, {});
    await ctx.routes.ready();

    await ctx.routes.inject(ASK);
    await ctx.routes.close();

    expect(frames.map((frame) => [frame.kind, frame.data['ask']])).toContainEqual([
      PRICE_PROGRESS_KIND,
      ASK_ID,
    ]);
  });

  it('a stop aborts a search in flight with the stopped reason, and the price is told as asked for until then', async () => {
    const held = Promise.withResolvers<AbortSignal>();
    const search: TradeClientOf<'poe1'>['search'] = async (input) => {
      held.resolve(input.signal);
      return new Promise((resolve) => {
        input.signal.addEventListener('abort', () => {
          resolve({ ok: false, error: STOPPED, archived: null });
        });
      });
    };
    const ctx = contextOf(
      { ...countingTrade2().client, search, leagues: unused, stashTabs: unused },
      [],
    );
    const started = await priceModule.start(ctx, {});
    await ctx.routes.ready();
    const asked = ctx.routes.inject(ASK);
    const signal = await held.promise;
    // S40 R30: what the pob module's background work waits for.
    const pricing = started.provides?.pricing;
    expect(pricing?.()).toBe(true);
    await started.stop?.();
    await asked;
    await ctx.routes.close();
    expect(signal.reason).toBe(SEND_ABORT.stopped);
    expect(pricing?.()).toBe(false);
  });

  it('a PoE1 search answered 400 Invalid query in a league the PoE1 list lacks answers 503 no-league naming the league (review W4)', async () => {
    const search: TradeClientOf<'poe1'>['search'] = async () =>
      Promise.resolve({
        ok: false,
        error: {
          kind: 'trade-error',
          status: 400,
          code: 2,
          message: 'Invalid query',
          class: 'query',
        },
        archived: null,
      });
    const leagues: TradeClientOf<'poe1'>['leagues'] = async () =>
      Promise.resolve({
        ok: true,
        value: { answer: [{ id: 'Standard', rules: [] }], ageMs: 0, lastError: null },
        archived: null,
      });
    const ctx = contextOf({ ...countingTrade2().client, search, leagues, stashTabs: unused }, []);
    await priceModule.start(ctx, {});
    await ctx.routes.ready();
    const res = await ctx.routes.inject(ASK);
    await ctx.routes.close();
    expect({ status: res.statusCode, body: res.json<unknown>() }).toEqual({
      status: 503,
      body: {
        ok: false,
        reason: 'no-league',
        error:
          'the trade site does not list the league Mercenaries (it lists Standard): trade2 answered 400: Invalid query',
        spend: { searches: 1, fetches: 0 },
      },
    });
  });
});
