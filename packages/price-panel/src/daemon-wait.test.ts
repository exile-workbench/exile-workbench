// @layer unit. S16 R35, AC37 (amended 09.12.2026): a price ask answered "the daemon is starting" re-asks once by itself when /ew/status answers 200 (a 1 s poll on a fake clock, at most 180 reads); a closed panel, a failed daemon or an answered ask never re-asks.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRequestSchema, type DaemonDown } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { DoorFetch, PriceGameAdapter } from './adapter.ts';
import type { Clock } from './limits.ts';
import { STILL_NOT_READY } from './panel-state.ts';
import { createPriceDoor, type DoorOutcome } from './price-door.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The S1 fixture's ok answer as the JSON text main answers. */
const okBody = async (label = 'ringExalted'): Promise<string> => {
  const page: unknown = await new Response(
    readFixture('packages/contracts/fixtures/price/page-price-item-poe2.json'),
  ).json();
  const cases = isRecord(page) ? page['cases'] : undefined;
  const entry = isRecord(cases) ? cases[label] : undefined;
  if (!isRecord(entry) || !isRecord(entry['response'])) {
    throw new Error(`page-price-item-poe2.json has no ${label}`);
  }
  return JSON.stringify(entry['response']);
};

const down = (daemon: DaemonDown): { readonly status: number; readonly body: string } => ({
  status: 502,
  body: JSON.stringify({ ok: false, error: 'x', detail: null, daemon }),
});
const STARTING = (elapsedSec: number) =>
  down({ state: 'starting', elapsedSec, attempt: null, of: null });
const FAILED = down({ state: 'failed', elapsedSec: 0, attempt: null, of: null });
const READY = { status: 200, body: '{"protocol":1,"ready":true}' } as const;

type Answer = { readonly status: number; readonly body: string };

/** A fake main answering /ew/price and /ew/status from two scripts, and a clock whose ticks the test fires. */
const world = (script: {
  readonly prices: { readonly status: number; readonly body: string }[];
  /** The /ew/status answer for the n-th read (1-based); a promise is a slow answer. */
  readonly status: (n: number) => Answer | Promise<Answer>;
}) => {
  const asked: string[] = [];
  const bodies: unknown[] = [];
  const reads = { n: 0 };
  const fetch: DoorFetch = async (path, init) => {
    await Promise.resolve();
    asked.push(path);
    if (typeof init.body === 'string') {
      const sent = parseJson(init.body, PriceRequestSchema, 'PriceRequest');
      bodies.push(sent.ok ? sent.value : init.body);
    }
    const next = path === '/ew/price' ? script.prices.shift() : await script.status(++reads.n);
    if (next === undefined) {
      throw new Error(`no answer left for ${path}`);
    }
    return { status: next.status, text: async () => Promise.resolve(next.body) };
  };
  const ticks = new Map<number, () => void>();
  const clock: Clock = {
    every: (fn) => {
      const id = ticks.size + 1;
      ticks.set(id, fn);
      return id;
    },
    stop: (id) => {
      ticks.delete(id);
    },
  };
  const outcomes: DoorOutcome[] = [];
  const adapter: Pick<PriceGameAdapter, 'requestOf' | 'host'> = {
    requestOf: (item) => ({ game: 'poe2', itemText: item.itemText, unit: 'exalted' }),
    host: {
      fetch,
      setClipboard: () => undefined,
      autoCopy: () => false,
      onProgress: () => () => undefined,
    },
  };
  const door = createPriceDoor({
    caller: 'panel',
    adapter,
    clock,
    onOutcome: (outcome) => outcomes.push(outcome),
  });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 50; i += 1) {
      await Promise.resolve();
    }
  };
  /** Fires every pending tick `seconds` times, settling the reads between. */
  const pass = async (seconds: number): Promise<void> => {
    for (let s = 0; s < seconds; s += 1) {
      for (const fn of [...ticks.values()]) {
        fn();
      }
      await flush();
    }
  };
  const priceAsks = (): number => asked.filter((path) => path === '/ew/price').length;
  return { door, outcomes, pass, flush, priceAsks, ticks, reads, bodies };
};

const ITEM = { itemText: 'Item Class: Rings\nRarity: Rare\n' } as const;

describe('daemon wait', () => {
  it('an ask answered starting shows the starting view, re-asks once when the daemon is ready after 5 s, and polls no more', async () => {
    const w = world({
      prices: [STARTING(2), { status: 200, body: await okBody() }],
      status: (n) => (n < 5 ? STARTING(2 + n) : READY),
    });
    await w.door.show(ITEM);
    expect(w.outcomes.at(-1)?.view).toBe('starting');

    await w.pass(10);
    expect(w.priceAsks()).toBe(2);
    expect(w.outcomes.at(-1)?.view).toBe('ok');
    expect(w.ticks.size).toBe(0);
    expect(w.reads.n).toBe(5);
  });

  it('a closed panel stops the poll and never re-asks', async () => {
    const w = world({ prices: [STARTING(1)], status: (n) => (n < 3 ? STARTING(n) : READY) });
    await w.door.show(ITEM);
    await w.pass(1);
    w.door.close();
    await w.pass(10);

    expect(w.priceAsks()).toBe(1);
    expect(w.ticks.size).toBe(0);
  });

  it('a failed daemon stops the poll with the failed view and never re-asks', async () => {
    const w = world({ prices: [STARTING(1)], status: () => FAILED });
    await w.door.show(ITEM);
    await w.pass(5);

    expect(w.priceAsks()).toBe(1);
    expect(w.outcomes.at(-1)?.view).toBe('fault');
    expect(w.ticks.size).toBe(0);
  });

  it('a failed answer to the ask itself starts no poll, and the poll gives up after 180 reads', async () => {
    const failed = world({ prices: [FAILED], status: () => READY });
    await failed.door.show(ITEM);
    await failed.pass(3);
    expect(failed.reads.n).toBe(0);
    expect(failed.priceAsks()).toBe(1);

    const slow = world({ prices: [STARTING(1)], status: (n) => STARTING(n) });
    await slow.door.show(ITEM);
    await slow.pass(200);
    expect(slow.reads.n).toBe(180);
    expect(slow.priceAsks()).toBe(1);
    expect(slow.ticks.size).toBe(0);
  });

  it('a re-ask answered starting again polls no more: one re-ask per ask', async () => {
    const w = world({
      prices: [STARTING(1), STARTING(0)],
      status: () => READY,
    });
    await w.door.show(ITEM);
    await w.pass(5);

    expect(w.priceAsks()).toBe(2);
    expect(w.ticks.size).toBe(0);
  });

  it('a refresh answered restarting is re-asked as it was sent, refresh true', async () => {
    const w = world({
      prices: [
        { status: 200, body: await okBody('replayed') },
        down({ state: 'restarting', elapsedSec: 1, attempt: 1, of: 3 }),
        { status: 200, body: await okBody() },
      ],
      status: () => READY,
    });
    await w.door.show(ITEM);
    await w.door.refresh();
    await w.pass(2);

    expect(w.priceAsks()).toBe(3);
    expect(w.bodies.at(-1)).toMatchObject({ refresh: true });
  });

  it('a slow /ew/status answer keeps one read in flight however many ticks pass', async () => {
    const slow = Promise.withResolvers<Answer>();
    const w = world({ prices: [STARTING(1)], status: async () => slow.promise });
    await w.door.show(ITEM);
    await w.pass(5);

    expect(w.reads.n).toBe(1);
    w.door.close();
    slow.resolve(READY);
    await w.flush();
    expect(w.priceAsks()).toBe(1);
  });

  it('a wait that ends without a ready daemon, after 180 reads or a re-ask answered starting again, draws the final state that says to press the key again', async () => {
    const final = { view: 'fault', reply: { kind: 'no-answer', cause: STILL_NOT_READY } };
    const slow = world({ prices: [STARTING(1)], status: (n) => STARTING(n) });
    await slow.door.show(ITEM);
    await slow.pass(181);
    expect(slow.outcomes.at(-1)).toMatchObject(final);

    const again = world({ prices: [STARTING(1), STARTING(0)], status: () => READY });
    await again.door.show(ITEM);
    await again.pass(2);
    expect(again.outcomes.at(-1)).toMatchObject(final);
  });

  it('the outcomes of the automatic re-ask are marked reasked, so the check never auto-copies them; the user ask is not', async () => {
    const w = world({
      prices: [STARTING(1), { status: 200, body: await okBody() }],
      status: () => READY,
    });
    await w.door.show(ITEM);
    expect(w.outcomes.every((o) => o.reasked !== true)).toBe(true);
    await w.pass(2);

    expect(w.outcomes.at(-1)).toMatchObject({ view: 'ok', reasked: true });
  });
});
