// @layer module. S6 R47, AC47: APT's real HostClipboard, patched and bundled, on a fake clipboard and fake time: presses in a
// row on a slow copy end on the item of the last press, the user's own clipboard comes back once, and the auto-copy of an
// earlier item landing between a newer copy and its read takes nothing from it, and is written when no newer copy comes.
// R55, AC65: the text is read only after Windows counted a change, and every 48 ms where the count cannot be read.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClock } from '../../src/adapters/clock.ts';
import { attachSetClipboard } from '../../src/main/set-clipboard.ts';
import {
  FAKE_KEY,
  fakeOf,
  hostOf,
  itemOf,
  loadHostClass,
  MINE,
  type Counter,
  type Fake,
  type Host,
} from '../harness/host-clipboard.ts';
import { applyPatches } from '../harness/patched-tree.ts';

/** What happens at a time of the row: a press, a copy landing. */
type Step = { readonly atMs: number; readonly run: () => void };

describe('HostClipboard', () => {
  let tree = '';
  let hostClass: unknown = null;
  const logged: string[] = [];
  const newHost = (setting = { restore: true }): Host => {
    if (typeof hostClass !== 'function') {
      throw new Error('the patched HostClipboard.ts exports no HostClipboard');
    }
    return hostOf(
      Reflect.construct(hostClass, [{ write: (line: string) => logged.push(line) }]),
      setting,
    );
  };
  beforeAll(async () => {
    tree = await applyPatches('apt');
    hostClass = await loadHostClass(tree);
  }, loadScaledMs(120_000));
  afterAll(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  let fake: Fake = fakeOf('counts');
  const useCounter = (counter: Counter): void => {
    fake = fakeOf(counter);
    Reflect.set(globalThis, FAKE_KEY, fake);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    logged.length = 0;
    useCounter('counts');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Three presses `gapMs` apart, each item's copy landing `landMs` after its key, run on the fake clock; the card is what
   * Shortcuts would send, the item of each press that was answered.
   */
  const pressRow = async (
    timing: { readonly landMs: number; readonly gapMs: number },
    host: Host,
    row: {
      readonly names?: readonly (string | null)[];
      readonly landed?: (press: number) => void;
    } = {},
  ): Promise<string[]> => {
    const card: string[] = [];
    const names = row.names ?? ['Doom Loop', 'Rune Band', 'Pain Circle'];
    const steps: Step[] = names.flatMap((name, i) => [
      {
        atMs: i * timing.gapMs,
        run: () => {
          host.read().then(
            (text) => card.push(text),
            () => undefined,
          );
        },
      },
      {
        atMs: i * timing.gapMs + timing.landMs,
        run: () => {
          if (name !== null) {
            fake.text = itemOf(name);
          }
          row.landed?.(i);
        },
      },
    ]);
    let now = 0;
    for (const step of steps.toSorted((a, b) => a.atMs - b.atMs)) {
      await vi.advanceTimersByTimeAsync(step.atMs - now);
      now = step.atMs;
      step.run();
    }
    await vi.advanceTimersByTimeAsync(5000);
    return card;
  };

  describe.each(['counts', 'zero', 'missing'] as const)(
    'presses in a row, user32: %s',
    (counter) => {
      beforeEach(() => {
        useCounter(counter);
      });

      for (const landMs of [20, 150, 300]) {
        for (const gapMs of [30, 150, 200]) {
          it(`a copy landing ${String(landMs)} ms after its key, presses ${String(gapMs)} ms apart: the card ends on the last item, the clipboard comes back once`, async () => {
            const host = newHost();
            const card = await pressRow({ landMs, gapMs }, host);

            expect(card.at(-1)).toBe(itemOf('Pain Circle'));
            expect(fake.text).toBe(MINE);
            expect(fake.writes.filter((text) => text === MINE)).toHaveLength(card.length);
            expect(host.polling()).toBe(false);
          });
        }
      }

      it("an earlier item's auto-copy landing between the newer copy and its read takes nothing from it", async () => {
        const host = newHost();
        const actions: ((payload: unknown) => void)[] = [];
        const bus = {
          onEventAnyClient: (_name: string, cb: (payload: unknown) => void) => actions.push(cb),
        };
        const write = (text: string): void => {
          fake.text = text;
          fake.writes.push(text);
        };
        attachSetClipboard(bus, { writeText: write }, (text) => host.hold(text));
        const card = await pressRow({ landMs: 150, gapMs: 30 }, host, {
          landed: (press) => {
            if (press === 2) {
              // Right after the last copy lands, before the next poll reads it.
              for (const act of actions) {
                act({ action: 'set-clipboard', text: '40 exalted' });
              }
            }
          },
        });

        expect(card.at(-1)).toBe(itemOf('Pain Circle'));
        expect(fake.text).toBe(MINE);
        expect(fake.writes).not.toContain('40 exalted');
      });

      it('two presses on one item end on it, once the second copy is waited out', async () => {
        const host = newHost();
        const card = await pressRow({ landMs: 150, gapMs: 30 }, host, {
          names: ['Doom Loop', 'Doom Loop'],
        });

        expect(card).toEqual([itemOf('Doom Loop')]);
        expect(fake.text).toBe(MINE);
      });

      it('a press inside a row whose copy never comes does not hold the row from the last item', async () => {
        const host = newHost();
        const card = await pressRow({ landMs: 150, gapMs: 150 }, host, {
          names: ['Doom Loop', null, 'Pain Circle'],
        });

        expect(card.at(-1)).toBe(itemOf('Pain Circle'));
        expect(fake.text).toBe(MINE);
      });

      it('with restore off the last item stays on the clipboard and his text is never written', async () => {
        const host = newHost({ restore: false });
        const card = await pressRow({ landMs: 150, gapMs: 30 }, host);

        expect(card.at(-1)).toBe(itemOf('Pain Circle'));
        expect(fake.text).toBe(itemOf('Pain Circle'));
        expect(fake.writes).not.toContain(MINE);
      });

      it("with restore off, the shown item's auto-copy held by a newer press that copies nothing is written when that press ends", async () => {
        const host = newHost({ restore: false });
        const actions: ((payload: unknown) => void)[] = [];
        attachSetClipboard(
          { onEventAnyClient: (_name: string, cb: (payload: unknown) => void) => actions.push(cb) },
          {
            writeText: (text) => {
              fake.text = text;
              fake.writes.push(text);
            },
          },
          (text) => host.hold(text),
        );
        // The first item is read, then a press that copies nothing reads while the first item's price arrives.
        const card = await pressRow({ landMs: 20, gapMs: 400 }, host, {
          names: ['Doom Loop', null],
          landed: (press) => {
            if (press === 1) {
              for (const act of actions) {
                act({ action: 'set-clipboard', text: '40 exalted' });
              }
            }
          },
        });

        expect(card).toEqual([itemOf('Doom Loop')]);
        expect(fake.text).toBe('40 exalted');
      });
    },
  );

  it('the auto-copy action is attached beside the clipboard reader, with its guard, and no longer in main.ts', () => {
    const shortcuts = readFileSync(join(tree, 'main', 'src', 'shortcuts', 'Shortcuts.ts'), 'utf8');
    const main = readFileSync(join(tree, 'main', 'src', 'main.ts'), 'utf8');

    expect(shortcuts).toContain(
      'attachSetClipboard(server, undefined, (text) => this.clipboard.holdWhileReading(text))',
    );
    expect(main).not.toContain('attachSetClipboard');
  });

  const clock = createClock();
  const DOOM = itemOf('Doom Loop');
  const landDoom = (): void => {
    fake.text = DOOM;
  };

  /** One press whose copy lands `landMs` after its key: its text, null for none, and when it was answered. */
  const pressOnce = async (
    host: Host,
    landMs: number,
    land: () => void = landDoom,
  ): Promise<{ readonly text: string | null; readonly atMs: number }> => {
    const start = clock.monoMs();
    const answered = (text: string | null) => ({ text, atMs: clock.monoMs() - start });
    const answer = host.read().then(answered, () => answered(null));
    clock.after(landMs, land);
    await vi.advanceTimersByTimeAsync(1000);
    return answer;
  };

  it.each([1, 47, 210])(
    'restore off: a copy landing %i ms after its key is the one read of the press, answered within 10 ms',
    async (landMs) => {
      const got = await pressOnce(newHost({ restore: false }), landMs);

      expect(got.text).toBe(DOOM);
      expect(got.atMs - landMs).toBeLessThanOrEqual(10);
      expect(fake.reads).toEqual([DOOM]);
      expect(fake.fine).toBe(0);
    },
  );

  it('restore on: his text is read once to be saved, and the clear of an old item is no copy', async () => {
    fake.text = itemOf('Old Ring');
    const got = await pressOnce(newHost(), 100);

    expect(got.text).toBe(DOOM);
    expect(fake.reads).toEqual([itemOf('Old Ring'), DOOM]);
    expect(fake.writes).toEqual(['', '']);
  });

  it('restore off: one item copied by two presses is answered twice, each in one read', async () => {
    const host = newHost({ restore: false });
    const texts = [(await pressOnce(host, 20)).text, (await pressOnce(host, 20)).text];

    expect(texts).toEqual([DOOM, DOOM]);
    expect(fake.reads).toEqual([DOOM, DOOM]);
    expect(fake.writes).toEqual([]);
  });

  it('a press that copies nothing over a standing item reads no text and ends at the limit', async () => {
    fake.text = DOOM;
    const got = await pressOnce(newHost({ restore: false }), 0, () => undefined);

    expect(got.text).toBeNull();
    expect(got.atMs).toBeGreaterThanOrEqual(500);
    expect(got.atMs).toBeLessThanOrEqual(510);
    expect(fake.reads).toEqual([]);
    expect(fake.fine).toBe(0);
    expect(logged).toEqual(['warn [ClipboardPoller] No item text found.']);
  });

  it("another program's text is read once and waited past", async () => {
    clock.after(50, () => {
      fake.text = 'a chat line';
    });
    const got = await pressOnce(newHost({ restore: false }), 200);

    expect(got.text).toBe(DOOM);
    expect(fake.reads).toEqual(['a chat line', DOOM]);
  });

  it('a copy another program holds shut is asked for again every 48 ms, though the count stands', async () => {
    clock.after(90, () => {
      fake.isShut = false;
    });
    const got = await pressOnce(newHost({ restore: false }), 10, () => {
      landDoom();
      fake.isShut = true;
    });

    expect(got.text).toBe(DOOM);
    expect(fake.reads).toEqual(['', '', DOOM]);
  });

  it('a copy in two steps is read once, when the count stands still for two looks', async () => {
    const host = newHost({ restore: false });
    clock.after(4, () => {
      fake.text = '';
    });
    const got = await pressOnce(host, 8);

    expect(got.text).toBe(DOOM);
    expect(fake.reads).toEqual([DOOM]);
  });

  it('a clipboard emptied by the game is not read until the text is there, however long it holds it open', async () => {
    const host = newHost({ restore: false });
    clock.after(4, () => {
      fake.text = '';
    });
    const got = await pressOnce(host, 90);

    expect(got.text).toBe(DOOM);
    expect(got.atMs - 90).toBeLessThanOrEqual(10);
    expect(fake.reads).toEqual([DOOM]);
  });

  it('a clipboard that is emptied and gets no text is never read, and the press ends at the limit', async () => {
    const got = await pressOnce(newHost({ restore: false }), 10, () => {
      fake.text = '';
    });

    expect(got.text).toBeNull();
    expect(got.atMs).toBeLessThanOrEqual(510);
    expect(fake.reads).toEqual([]);
  });

  it('the answered item still stands and the count moves before the copy lands: the new item is answered', async () => {
    const host = newHost({ restore: false });
    await pressOnce(host, 20);
    clock.after(10, fake.touch);
    const got = await pressOnce(host, 80, () => {
      fake.text = itemOf('Rune Band');
    });

    expect(got.text).toBe(itemOf('Rune Band'));
  });

  it('presses in a row over the answered item, touched before the copies: the card ends on the last item', async () => {
    const host = newHost({ restore: false });
    await pressOnce(host, 20);
    clock.after(10, fake.touch);
    const card = await pressRow({ landMs: 80, gapMs: 60 }, host, {
      names: ['Rune Band', 'Pain Circle', 'Ghoul Turn'],
    });

    expect(card).toEqual([itemOf('Ghoul Turn')]);
  });

  it('the answered item copied again is answered within 120 ms, and at once when a price took its place', async () => {
    const host = newHost({ restore: false });
    await pressOnce(host, 20);
    const again = await pressOnce(host, 20);
    // The panel's auto-copy of the price, as attachSetClipboard writes it.
    expect(host.hold('40 exalted')).toBe(false);
    fake.text = '40 exalted';
    const afterPrice = await pressOnce(host, 20);

    expect([again.text, afterPrice.text]).toEqual([DOOM, DOOM]);
    expect(again.atMs - 20).toBeGreaterThanOrEqual(100);
    expect(again.atMs - 20).toBeLessThanOrEqual(120);
    expect(afterPrice.atMs - 20).toBeLessThanOrEqual(10);
  });

  it.each([
    { what: "the first press's own read", restore: true, fromMs: 0 },
    { what: 'a read of the row', restore: false, fromMs: 5 },
  ])('$what throws: that press fails and the next one is answered', async ({ restore, fromMs }) => {
    const host = newHost({ restore });
    fake.isBroken = fromMs === 0;
    clock.after(fromMs, () => {
      fake.isBroken = true;
    });
    const broken = await pressOnce(host, 20);
    const isStuck = host.polling();
    fake.isBroken = false;
    fake.text = MINE;
    const next = await pressOnce(host, 20);

    expect(broken.text).toBeNull();
    expect(isStuck).toBe(false);
    expect(next.text).toBe(DOOM);
    expect(fake.fine).toBe(0);
  });

  it('restore turned on while a press reads writes nothing: his text was not saved', async () => {
    const host = newHost({ restore: false });
    clock.after(10, () => {
      host.set({ restore: true });
    });
    await pressOnce(host, 50);

    expect(fake.text).toBe(DOOM);
    expect(fake.writes).toEqual([]);
  });

  it.each([
    { counter: 'missing', why: 'koffi.node could not be found' },
    { counter: 'zero', why: 'Windows answers 0' },
  ] as const)(
    'user32: $counter: one warning at start, then the text is read every 48 ms as before',
    async ({ counter, why }) => {
      useCounter(counter);
      const host = newHost({ restore: false });
      const warned = [...logged];
      const got = await pressOnce(host, 100);

      expect(warned).toEqual([
        `warn [ClipboardPoller] the clipboard's change count cannot be read, a price key reads the text every 48 ms: ${why}`,
      ]);
      expect(got).toEqual({ text: DOOM, atMs: 144 });
      expect(fake.reads).toEqual([MINE, MINE, MINE, DOOM]);
      expect(logged).toEqual(warned);
    },
  );
});
