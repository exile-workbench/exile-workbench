// @layer unit. S21 R19, R20, AC16: the door sends a fresh ask id per send as x-ew-ask, takes the host's progress events
// of its current send only while it runs, in rising seq, drops them on a new item and leaves no host listener at close.
import type { PriceProgress, PriceRequest } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { DoorFetch, PanelHost, PanelItem, ProgressEvent } from './adapter.ts';
import { createPriceDoor, type DoorOutcome } from './price-door.ts';

const ANSWER = '{"ok":false,"error":"no rates yet","reason":"no-rates"}';

/** A main that answers each /ew/price only when its `answer` is called, every sent header kept. */
const heldMain = () => {
  const asks: { readonly ask: string | undefined; readonly answer: () => void }[] = [];
  const fetch: DoorFetch = async (_path, init) =>
    new Promise((resolve) => {
      asks.push({
        ask: init.headers?.['x-ew-ask'],
        answer: () => {
          resolve({ status: 503, text: async () => Promise.resolve(ANSWER) });
        },
      });
    });
  return { asks, fetch };
};

/** A host whose progress listeners the test calls and counts. */
const fakeHost = (fetch: DoorFetch) => {
  const listeners = new Set<(event: ProgressEvent) => void>();
  const host: PanelHost = {
    fetch,
    setClipboard: () => undefined,
    autoCopy: () => false,
    onProgress: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const emit = (seq: number, ask: string, n: number): void => {
    const progress: PriceProgress = {
      ask,
      phase: 'searching',
      search: { n, of: 5 },
      wait: null,
      provisional: null,
    };
    for (const listener of [...listeners]) {
      listener({ seq, progress });
    }
  };
  return { host, emit, listeners };
};

const requestOf = (item: PanelItem): PriceRequest => ({
  game: 'poe2',
  itemText: item.itemText,
  unit: 'exalted',
});

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 5; tick += 1) {
    await Promise.resolve();
  }
};

/** A door over a held main, every outcome kept. */
const heldDoor = () => {
  const main = heldMain();
  const { host, emit, listeners } = fakeHost(main.fetch);
  const outcomes: DoorOutcome[] = [];
  const door = createPriceDoor({
    caller: 'panel',
    adapter: { requestOf, host },
    onOutcome: (o) => outcomes.push(o),
  });
  return { main, emit, listeners, outcomes, door };
};

const drawn = (outcomes: readonly DoorOutcome[]) =>
  outcomes.map((o) => [o.view, o.progress?.search?.n ?? null]);

describe('door progress', () => {
  it('sends a 16-hex-digit ask id as x-ew-ask', async () => {
    const d = heldDoor();

    const shown = d.door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();
    const sent = d.main.asks[0]?.ask;
    d.main.asks[0]?.answer();
    await shown;

    expect(sent).toMatch(/^[0-9a-f]{16}$/u);
  });

  it("draws its own ask's progress in rising seq only: seq 3 and 5, never seq 2 after 3 or another ask's", async () => {
    const d = heldDoor();
    const shown = d.door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();
    const id = d.main.asks[0]?.ask ?? '';

    d.emit(3, id, 1);
    d.emit(2, id, 2);
    d.emit(4, 'ffffffffffffffff', 3);
    d.emit(5, id, 4);
    d.main.asks[0]?.answer();
    await shown;

    expect(drawn(d.outcomes)).toEqual([
      ['running', null],
      ['running', 1],
      ['running', 4],
      ['refused', null],
    ]);
  });

  it('draws no event of its ask after the reply', async () => {
    const d = heldDoor();
    const shown = d.door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();
    const first = d.main.asks[0];
    first?.answer();
    await shown;

    d.emit(6, first?.ask ?? '', 5);

    expect(drawn(d.outcomes)).toEqual([
      ['running', null],
      ['refused', null],
    ]);
  });

  it("a new item sends a new ask id and drops the old ask's progress from its first outcome on", async () => {
    const d = heldDoor();
    const shown = d.door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();
    const id = d.main.asks[0]?.ask ?? '';
    d.emit(3, id, 1);
    d.main.asks[0]?.answer();
    await shown;

    const next = d.door.show({ itemText: 'Rarity: Rare\nBelt' });
    await flush();
    d.emit(7, id, 2);
    const afterOldEvent = d.outcomes.at(-1);
    d.main.asks[1]?.answer();
    await next;

    expect(d.main.asks[1]?.ask).toMatch(/^[0-9a-f]{16}$/u);
    expect(d.main.asks[1]?.ask).not.toBe(id);
    expect(afterOldEvent).toEqual({
      view: 'running',
      reply: null,
      canRefresh: false,
      progress: null,
    });
  });

  it('holds one host listener from its creation and none after close', async () => {
    const d = heldDoor();
    const listenersAtCreation = d.listeners.size;
    const shown = d.door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();

    d.door.close();
    d.main.asks[0]?.answer();
    await shown;

    expect(listenersAtCreation).toBe(1);
    expect(d.listeners.size).toBe(0);
  });

  it('draws no frame of its ask that arrives after a budget refusal while the status read is out', async () => {
    const status = Promise.withResolvers<undefined>();
    const sent: { ask: string } = { ask: '' };
    const fetch: DoorFetch = async (path, init) => {
      if (path === '/ew/price') {
        sent.ask = init.headers?.['x-ew-ask'] ?? '';
        return {
          status: 429,
          text: async () =>
            Promise.resolve('{"ok":false,"error":"budget","reason":"budget","retryAfterSec":3}'),
        };
      }
      await status.promise;
      return { status: 200, text: async () => Promise.resolve('not a status') };
    };
    const { host, emit } = fakeHost(fetch);
    const outcomes: DoorOutcome[] = [];
    const door = createPriceDoor({
      caller: 'panel',
      adapter: { requestOf, host },
      onOutcome: (o) => outcomes.push(o),
    });

    const shown = door.show({ itemText: 'Rarity: Rare\nRing' });
    await flush();
    emit(7, sent.ask, 1);
    status.resolve(undefined);
    await shown;

    expect(outcomes.map((o) => [o.view, o.progress?.search?.n ?? null])).toEqual([
      ['running', null],
      ['refused', null],
    ]);
  });
});
