// @layer unit. S20 R27, AC19: an ask with no answer and no progress for 15 s asks whether the daemon lives; a daemon that does
// not say so is a fault and the next press asks again, a living one is waited for as long as it takes.
import { describe, expect, it } from 'vitest';
import type { DoorFetch, PanelItem, ProgressEvent } from './adapter.ts';
import { createPriceDoor, type DoorOutcome } from './price-door.ts';

const RING = { itemText: 'Rarity: Rare\nRing' } as const satisfies PanelItem;

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 30; turn += 1) {
    await Promise.resolve();
  }
};

/** A main whose price never comes; `status` answers a status read, null = that one hangs too. */
const silentWorld = (status: () => number | null) => {
  const asked: string[] = [];
  const cut: string[] = [];
  const ids: string[] = [];
  const fetch: DoorFetch = async (path, init) => {
    asked.push(path);
    ids.push(init.headers?.['x-ew-ask'] ?? '');
    const code = path === '/ew/status' ? status() : null;
    return code === null
      ? new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            cut.push(path);
            reject(
              init.signal?.reason instanceof Error
                ? init.signal.reason
                : new Error(String(init.signal?.reason)),
            );
          });
        })
      : { status: code, text: async () => Promise.resolve('{}') };
  };
  const ticks = new Map<number, () => void>();
  const listeners = new Set<(event: ProgressEvent) => void>();
  const outcomes: DoorOutcome[] = [];
  const door = createPriceDoor({
    caller: 'panel',
    adapter: {
      requestOf: (item) => ({ game: 'poe2', itemText: item.itemText, unit: 'exalted' }),
      host: {
        fetch,
        setClipboard: () => undefined,
        autoCopy: () => false,
        onProgress: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    onOutcome: (outcome) => outcomes.push(outcome),
    clock: {
      every: (fn) => {
        ticks.set(ticks.size + 1, fn);
        return ticks.size;
      },
      stop: (id) => {
        ticks.delete(id);
      },
    },
  });
  const pass = async (seconds: number): Promise<void> => {
    for (let second = 0; second < seconds; second += 1) {
      for (const tick of [...ticks.values()]) {
        tick();
      }
      await flush();
    }
  };
  const progress = (seq: number): void => {
    const ask = ids.findLast((id) => id !== '') ?? '';
    for (const listener of listeners) {
      listener({
        seq,
        progress: {
          ask,
          phase: 'searching',
          search: { n: seq, of: 9 },
          wait: null,
          provisional: null,
        },
      });
    }
  };
  return { door, asked, cut, outcomes, ticks, pass, progress, last: () => outcomes.at(-1)?.view };
};

const press = (w: ReturnType<typeof silentWorld>): void => {
  w.door.show({ ...RING }, { press: true }).catch(() => undefined);
};

describe('a daemon that says nothing', () => {
  it.each([
    { how: 'answers no status twice', status: () => 502, seconds: 30 },
    { how: 'hangs on the status too', status: () => null, seconds: 45 },
  ])(
    'that $how is a fault, its ask is cut, and the next press asks again',
    async ({ status, seconds }) => {
      const w = silentWorld(status);
      press(w);
      await w.pass(seconds - 1);
      expect(w.last()).toBe('running');
      await w.pass(1);

      expect(w.last()).toBe('fault');
      expect(w.cut).toContain('/ew/price');
      expect(w.ticks.size).toBe(0);
      press(w);
      await flush();
      expect(w.asked.filter((path) => path === '/ew/price')).toHaveLength(2);
      expect(w.last()).toBe('running');
    },
  );

  it('that still answers its status is waited for, however long the check takes', async () => {
    const w = silentWorld(() => 200);
    press(w);
    await w.pass(600);

    expect(w.last()).toBe('running');
    expect(w.asked.filter((path) => path === '/ew/status')).toHaveLength(40);
  });

  it('that fails one status read and answers the next is waited for', async () => {
    const codes = [502, 200];
    const w = silentWorld(() => codes[(w.asked.length - 2) % 2] ?? null);
    press(w);
    await w.pass(300);

    expect(w.asked.filter((path) => path === '/ew/status')).toHaveLength(20);
    expect(w.last()).toBe('running');
    expect(w.cut).toEqual([]);
  });

  it('whose progress arrives is not asked at all, and a closed panel asks no more', async () => {
    const w = silentWorld(() => 502);
    press(w);
    await flush();
    for (const seq of [1, 2, 3]) {
      await w.pass(14);
      w.progress(seq);
    }
    expect(w.asked).toEqual(['/ew/price']);

    w.door.close();
    await w.pass(60);
    expect(w.asked).toEqual(['/ew/price']);
    expect(w.ticks.size).toBe(0);
  });
});
