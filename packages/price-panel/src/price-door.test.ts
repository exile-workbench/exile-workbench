// @layer unit. S6 R29, X34: the door asks POST /ew/price on main's own origin when the item, the unit or the unique
// pick changes, sends refresh only from the refresh button on a cached answer, and sets no client timeout.
import { readFixture } from '@exile-workbench/config/testing';
import {
  parseJson,
  PriceRequestSchema,
  type Poe2PriceRequest,
  type PriceRequest,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { DoorFetch, PanelItem, PriceGameAdapter } from './adapter.ts';
import { createPriceDoor, type DoorOutcome } from './price-door.ts';

const PAGE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

type Answer = { readonly status: number; readonly body: string };
type Call = { readonly path: string; readonly init: Readonly<Record<string, unknown>> };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One case's response of page-price-item-poe2.json as the JSON text main answers. */
const caseBody = async (label: string): Promise<string> => {
  const page: unknown = await new Response(readFixture(PAGE)).json();
  const cases = isRecord(page) ? page['cases'] : undefined;
  const entry = isRecord(cases) ? cases[label] : undefined;
  if (!isRecord(entry) || !isRecord(entry['response'])) {
    throw new Error(`page-price-item-poe2.json has no case ${label}`);
  }
  return JSON.stringify(entry['response']);
};

/** A fake main: answers in order, every call recorded with its init as sent. */
const fakeMain = (answers: Answer[]) => {
  const calls: Call[] = [];
  const fetch: DoorFetch = async (path, init) => {
    await Promise.resolve();
    calls.push({ path, init: { ...init } });
    const next = answers.shift();
    if (next === undefined) {
      throw new Error(`no answer left for ${path}`);
    }
    const text = async (): Promise<string> => {
      await Promise.resolve();
      return next.body;
    };
    return { status: next.status, text };
  };
  return { calls, fetch };
};

const sentRequest = (call: Call | undefined): PriceRequest => {
  const body = call?.init['body'];
  if (typeof body !== 'string') {
    throw new Error('the call carries no body');
  }
  const parsed = parseJson(body, PriceRequestSchema, 'PriceRequest');
  if (!parsed.ok) {
    throw new Error(`the body is not a PriceRequest: ${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.value;
};

const RING = 'Item Class: Rings\nRarity: Rare\n';

// The item as shown with the game's unit setting of that moment: the PoE2 adapter reads it inside requestOf (S21 R2).
// S25 R10: the PoE2 adapter's unit is the poe2 branch's.
type Poe2Unit = Poe2PriceRequest['unit'];
type Shown = PanelItem & { readonly unit: Poe2Unit };

const asked = (itemText: string, unit: Poe2Unit, unidUnique?: string): Shown =>
  unidUnique === undefined ? { itemText, unit } : { itemText, unit, unidUnique };

const unitOf = (item: PanelItem): Poe2Unit =>
  Reflect.get(item, 'unit') === 'chaos' ? 'chaos' : 'exalted';

/** The PoE2 adapter as the mount builds it, over the fake main. */
const poe2 = (fetch: DoorFetch): Pick<PriceGameAdapter, 'requestOf' | 'host'> => ({
  requestOf: (item) => ({
    game: 'poe2',
    itemText: item.itemText,
    unit: unitOf(item),
    ...(item.unidUnique === undefined ? {} : { unidUnique: item.unidUnique }),
  }),
  host: {
    fetch,
    setClipboard: () => undefined,
    autoCopy: () => false,
    onProgress: () => () => undefined,
  },
});
const BELT = 'Item Class: Belts\nRarity: Unique\n';

describe('price door', () => {
  it('it asks POST /ew/price with game poe2 on an item, unit or pick change, refresh true only from the refresh button on a cached answer, and sets no client timeout', async () => {
    const fresh = await caseBody('ringExalted');
    const replayed = await caseBody('replayed');
    const main = fakeMain([
      { status: 200, body: fresh },
      { status: 200, body: replayed },
      { status: 200, body: fresh },
      { status: 200, body: fresh },
      { status: 200, body: fresh },
    ]);
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'panel',
      adapter: poe2(main.fetch),
      onOutcome: (o) => outcomes.push(o),
    });

    await door.show(asked(RING, 'exalted'));
    expect(main.calls).toHaveLength(1);
    expect(outcomes.map((o) => [o.view, o.canRefresh])).toEqual([
      ['running', false],
      ['ok', false],
    ]);
    // A fresh answer shows no refresh button: a click on it sends nothing.
    await door.refresh();
    // The same item again is no change.
    await door.show(asked(RING, 'exalted'));
    expect(main.calls).toHaveLength(1);

    await door.show(asked(RING, 'chaos')); // unit change, the answer is cached
    expect(outcomes.at(-1)).toMatchObject({ view: 'ok', canRefresh: true });
    await door.refresh();
    await door.show(asked(RING, 'chaos', 'Waistgate')); // pick change
    await door.show(asked(BELT, 'chaos', 'Waistgate')); // item change
    expect(main.calls).toHaveLength(5);

    expect(main.calls.map((c) => sentRequest(c))).toEqual([
      { game: 'poe2', itemText: RING, unit: 'exalted' },
      { game: 'poe2', itemText: RING, unit: 'chaos' },
      { game: 'poe2', itemText: RING, unit: 'chaos', refresh: true },
      { game: 'poe2', itemText: RING, unit: 'chaos', unidUnique: 'Waistgate' },
      { game: 'poe2', itemText: BELT, unit: 'chaos', unidUnique: 'Waistgate' },
    ]);
    for (const call of main.calls) {
      // main's own origin (X34): a path, never a host. The signal is the door's own cut of a superseded ask, no
      // timeout: a settled ask's signal never aborted (in-game 01.11 D2).
      expect(call.path).toBe('/ew/price');
      const { body, signal, ...rest } = call.init;
      expect(typeof body).toBe('string');
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal instanceof AbortSignal && signal.aborted).toBe(false);
      // The caller names itself for main's log (F3b); S21 R19 adds the send's fresh ask id.
      const ask: unknown = Reflect.get(Object(rest['headers']), 'x-ew-ask');
      expect(ask).toMatch(/^[0-9a-f]{16}$/u);
      expect(rest).toStrictEqual({
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ew-caller': 'panel', 'x-ew-ask': ask },
      });
    }
  });

  it('a budget refusal is drawn refused with no further read, and a late answer never draws over a newer item', async () => {
    const budget = JSON.stringify({
      ok: false,
      error: 'budget',
      reason: 'budget',
      retryAfterSec: 3,
    });
    const main = fakeMain([{ status: 429, body: budget }]);
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'panel',
      adapter: poe2(main.fetch),
      onOutcome: (o) => outcomes.push(o),
    });
    await door.show(asked(RING, 'exalted'));
    expect(main.calls.map((c) => [c.path, c.init['method']])).toEqual([['/ew/price', 'POST']]);
    expect(outcomes.at(-1)?.view).toBe('refused');

    const fresh = await caseBody('ringExalted');
    const late = fakeMain([
      { status: 200, body: fresh },
      { status: 200, body: fresh },
    ]);
    const drawn: DoorOutcome[] = [];
    const second = createPriceDoor({
      caller: 'panel',
      adapter: poe2(late.fetch),
      onOutcome: (o) => drawn.push(o),
    });
    const first = second.show(asked(RING, 'exalted'));
    const next = second.show(asked(BELT, 'exalted'));
    await Promise.all([first, next]);
    expect(drawn.map((o) => o.view)).toEqual(['running', 'running', 'ok']);
  });

  it('the same item asks again after a refusal or no answer, never while its ask is in flight or after a 200', async () => {
    const fresh = await caseBody('ringExalted');
    const refused = JSON.stringify({ ok: false, error: 'bad item' });
    const main = fakeMain([
      { status: 400, body: refused },
      { status: 200, body: fresh },
    ]);
    const thrown: DoorFetch = async (path, init) => {
      if (main.calls.length === 1) {
        main.calls.push({ path, init: { ...init } });
        throw new Error('main unreachable');
      }
      return main.fetch(path, init);
    };
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'panel',
      adapter: poe2(thrown),
      onOutcome: (o) => outcomes.push(o),
    });
    const item = asked(RING, 'exalted');

    // Two shows of one item while the first ask runs: one ask.
    await Promise.all([door.show(item), door.show(item)]);
    expect(main.calls).toHaveLength(1);
    expect(outcomes.at(-1)?.view).toBe('refused');

    await door.show(item); // after the refusal: asks again, and main is unreachable
    expect(main.calls).toHaveLength(2);
    expect(outcomes.at(-1)?.view).toBe('fault');

    await door.show(item); // after no answer: asks again, 200
    expect(main.calls).toHaveLength(3);
    expect(outcomes.at(-1)?.view).toBe('ok');

    await door.show(item); // after the 200: no ask
    expect(main.calls).toHaveLength(3);
  });

  it('a new item aborts the ask still in flight for the item before it, whose late reply is never drawn, and the new ask runs uncut (in-game 01.11 D2)', async () => {
    const fresh = await caseBody('ringExalted');
    const signals: AbortSignal[] = [];
    // main holds the first ask until its signal aborts, then rejects as fetch does; the second answers at once.
    const held: DoorFetch = async (_path, init) => {
      const { signal } = init;
      if (signal === undefined) {
        throw new Error('the ask carries no signal');
      }
      signals.push(signal);
      if (signals.length === 1) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('This operation was aborted', 'AbortError'));
          });
        });
      }
      return { status: 200, text: async () => Promise.resolve(fresh) };
    };
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'quick',
      adapter: poe2(held),
      onOutcome: (o) => outcomes.push(o),
    });

    const first = door.show(asked(RING, 'exalted'));
    await Promise.resolve();
    expect(signals.map((s) => s.aborted)).toEqual([false]);
    const second = door.show(asked(BELT, 'exalted'));
    await Promise.all([first, second]);

    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    // The cut ask draws nothing: no fault for the item no longer shown.
    expect(outcomes.map((o) => o.view)).toEqual(['running', 'running', 'ok']);
  });

  it('a press of the same item asks again after a 200, never while its ask is in flight', async () => {
    const fresh = await caseBody('ringExalted');
    const replayed = await caseBody('replayed');
    const main = fakeMain([
      { status: 200, body: fresh },
      { status: 200, body: replayed },
    ]);
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'panel',
      adapter: poe2(main.fetch),
      onOutcome: (o) => outcomes.push(o),
    });
    const item = asked(RING, 'exalted');

    // Two presses while the first ask runs: one ask.
    await Promise.all([door.show(item, { press: true }), door.show(item, { press: true })]);
    expect(main.calls).toHaveLength(1);

    await door.show(item, { press: true }); // after the 200: a press asks again, the daemon's cache answers
    expect(main.calls).toHaveLength(2);
    expect(main.calls.map((c) => sentRequest(c))).toEqual([
      { game: 'poe2', itemText: RING, unit: 'exalted' },
      { game: 'poe2', itemText: RING, unit: 'exalted' },
    ]);
    expect(outcomes.at(-1)).toMatchObject({ view: 'ok', canRefresh: true });
  });
});
