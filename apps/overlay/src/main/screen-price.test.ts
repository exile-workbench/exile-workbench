// @layer unit. S39 R1-R4, AC7, AC8: which press shows which answer: the screen key is one read and leaves nothing to copy, a newer press replaces, Esc, a click, the wheel or the lost front gives up, a silent daemon gets a plain reason, and the next picture waits until the last labels are gone.
import { fakeClock, flush } from '@exile-workbench/config/testing';
import { screenEventOf, type ScreenPriceEvent } from '@exile-workbench/price-panel/screen-event';
import { describe, expect, it } from 'vitest';
import { screenAction } from '../poe2-panel/quick/screen-key.ts';
import type { EwDaemon } from './ew-routes.ts';
import { gemAnswer } from './gem-prices.testkit.ts';
import { createScreenPrice, type ScreenHost } from './screen-price.ts';

type Client = Extract<EwDaemon, { kind: 'running' }>['client'];
type Reply = Awaited<ReturnType<NonNullable<Client['readScreen']>>>;
type Ask = {
  readonly body: string;
  readonly gone: AbortSignal;
  readonly answer: (reply: Reply) => void;
};

const ALT_G = screenAction({ screenPriceKey: 'Alt + G' })?.action;
const STARTING = 'not sure: the daemon is still starting, press again in a few seconds';
const PRICE_KEY = { type: 'copy-item', target: 'price-check', focusOverlay: true } as const;

const reply = (body: object, status = 200): Reply => ({
  kind: 'answer',
  status,
  body: JSON.stringify(body),
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
});

/** A "not sure" told apart by the text it read. */
const answerOf = (read: string): object => ({
  kind: 'not-sure',
  game: 'poe2',
  reason: 'no-list',
  text: 'not sure: no reward list on the screen',
  read,
});

const GEMS = ['Rain of Blades', 'Hollow Shell'] as const;
/** A whole list of a priced rune and two gems that wait. */
const gemList = (): object => {
  const row = (text: string, item: object) => ({
    ...{ text, box: { x: 0, y: 0, w: 9, h: 9 }, count: 1, level: null },
    item: { name: text, score: 100, price: null, why: null, warnings: [], ...item },
  });
  return {
    ...{ kind: 'list', game: 'poe2', isWhole: true, unpriced: 2 },
    best: { row: 0, mark: 'best of the rows read' },
    rows: [
      row('Mind Rune', { price: { chaos: 1, divine: 0.005 } }),
      ...GEMS.map((name) => row(name, { ask: `the text of ${name}` })),
    ],
  };
};

const unused = async (): Promise<never> => Promise.reject(new Error('not used'));

const world = (
  o: {
    readonly daemon?: EwDaemon | 'never answers';
    readonly page?: 'silent';
    readonly switch?: 'off';
  } = {},
) => {
  const time = fakeClock();
  const asks: Ask[] = [];
  const gemAsks: (Ask & { readonly caller: unknown })[] = [];
  const sent: ScreenPriceEvent[] = [];
  const lines: string[] = [];
  const heard = new Map<string, (event: { readonly keycode?: number }) => void>();
  const page: { confirm: (payload: unknown) => void } = { confirm: () => undefined };
  const window: { front: (isActive: unknown) => void } = { front: () => undefined };
  const host: ScreenHost = {
    window: {
      bounds: { x: 1920, y: -10 },
      on: (_event, listener) => {
        window.front = listener;
      },
    },
    input: { on: (event, listener) => heard.set(event, listener) },
  };
  const client: Client = {
    price: async (body, { caller, gone = AbortSignal.abort() } = {}) =>
      new Promise<Reply>((resolve) => {
        gemAsks.push({ body, caller, gone, answer: resolve });
      }),
    status: unused,
    readScreen: async (body, gone) =>
      new Promise<Reply>((resolve) => {
        asks.push({ body, gone, answer: resolve });
      }),
  };
  const price = createScreenPrice({
    host,
    pipe: {
      sendEventTo: (_target, { payload }) => {
        const event = screenEventOf(payload);
        if (event !== null) {
          sent.push(event);
        }
        if (event?.kind === 'clear' && o.page !== 'silent') {
          page.confirm({ seq: event.seq });
        }
      },
      onEventAnyClient: (_name, cb) => {
        page.confirm = cb;
      },
    },
    daemon: async () =>
      o.daemon === 'never answers'
        ? new Promise<never>(() => undefined)
        : Promise.resolve(o.daemon ?? { kind: 'running', client }),
    isOn: () => o.switch !== 'off',
    cursor: () => ({ x: 2020.4, y: 40 }),
    game: () => 'poe2',
    clock: { after: time.clock.setTimer },
    log: (line) => lines.push(line),
  });
  const press = async (action: unknown = ALT_G) => {
    const started = price.press(action);
    await flush();
    return started;
  };
  /** What was drawn, by the text of its answer or its failure. */
  const shown = (): readonly (string | null)[] =>
    sent.flatMap((event) => {
      if (event.kind === 'clear') {
        return [];
      }
      const { view } = event;
      if (view.kind === 'failed') {
        return [view.text];
      }
      return [view.answer.kind === 'not-sure' ? view.answer.read : view.answer.kind];
    });
  return { time, asks, gemAsks, sent, lines, page, window, heard, price, press, shown };
};

type World = ReturnType<typeof world>;

/** One press whose read answered `read`. */
const showOne = async (w: World, read: string): Promise<void> => {
  const before = w.asks.length;
  await w.press();
  w.asks[before]?.answer(reply(answerOf(read)));
  await flush();
};

describe('the screen price press', () => {
  it('the screen key is one read at the cursor in whole client pixels with nothing left to copy, and its answer is shown', async () => {
    const w = world();
    expect(await w.press()).toBe(true);
    expect(w.asks.map(({ body }) => body)).toEqual([
      JSON.stringify({ game: 'poe2', cursor: { x: 100, y: 50 } }),
    ]);

    w.asks[0]?.answer(reply(answerOf('one')));
    await flush();

    expect(w.shown()).toEqual(['one']);
    expect(w.sent[0]).toMatchObject({ kind: 'show', at: { x: 100, y: 50 } });
  });

  it('a second press ends the first read, and only the second answer is shown (AC8)', async () => {
    const w = world();
    await w.press();
    await w.press();
    expect(w.asks.map(({ gone }) => gone.aborted)).toEqual([true, false]);

    w.asks[0]?.answer(reply(answerOf('first')));
    w.asks[1]?.answer(reply(answerOf('second')));
    await flush();
    expect(w.shown()).toEqual(['second']);
  });

  it.each([
    ['Esc', (w: World) => w.heard.get('keydown')?.({ keycode: 1 })],
    ['a click', (w: World) => w.heard.get('mousedown')?.({})],
    ['the wheel', (w: World) => w.heard.get('wheel')?.({})],
    [
      'the game losing the front',
      (w: World) => {
        w.window.front(false);
      },
    ],
    [
      'the ordinary price key',
      (w: World) => {
        w.price.press(PRICE_KEY);
      },
    ],
  ])('%s takes the labels off and ends a running read', async (_what, leave) => {
    const w = world();
    await showOne(w, 'one');
    leave(w);
    expect(w.sent.map(({ kind }) => kind)).toEqual(['show', 'clear']);

    await w.press();
    leave(w);
    expect(w.asks[1]?.gone.aborted).toBe(true);
    w.asks[1]?.answer(reply(answerOf('late')));
    await flush();
    expect(w.shown()).toEqual(['one']);
  });

  it('the ordinary price key asks for no read and is left to its copy', async () => {
    const w = world();

    expect(await w.press(PRICE_KEY)).toBe(false);
    expect(w.asks).toEqual([]);
  });

  it('another key and the game coming back to the front leave the labels', async () => {
    const w = world();
    await showOne(w, 'one');
    w.heard.get('keydown')?.({ keycode: 34 });
    w.window.front(true);

    expect(w.sent.map(({ kind }) => kind)).toEqual(['show']);
  });

  it('takes no picture while the last labels are on the screen: the next read waits for the page to confirm (R2)', async () => {
    const w = world({ page: 'silent' });
    await showOne(w, 'one');
    await w.press();
    expect(w.sent.at(-1)).toEqual({ kind: 'clear', seq: 1 });
    expect(w.asks).toHaveLength(1);

    w.page.confirm({ seq: 0 });
    await flush();
    expect(w.asks).toHaveLength(1);
    w.page.confirm({ seq: 1 });
    await flush();
    expect(w.asks).toHaveLength(2);
  });

  it('a page that never confirms gets no read, and the player and the log get the reason', async () => {
    const w = world({ page: 'silent' });
    await showOne(w, 'one');
    await w.press();
    await w.time.advance(500);

    expect(w.asks).toHaveLength(1);
    expect(w.shown().at(-1)).toBe(
      'not sure: the last prices were still on the screen, press again',
    );
    expect(w.lines.at(-1)).toContain('the last prices were still on the screen');
  });

  it('the labels come off by themselves after 20 s, a newer answer has its own 20 s', async () => {
    const w = world();
    await showOne(w, 'one');
    await w.time.advance(19_000);
    await showOne(w, 'two');
    await w.time.advance(19_999);
    expect(w.sent.map(({ kind }) => kind)).toEqual(['show', 'clear', 'show']);
    await w.time.advance(1);

    expect(w.sent.map(({ kind }) => kind)).toEqual(['show', 'clear', 'show', 'clear']);
  });

  it('a daemon that still starts is said so within a second, and its late answer asks for no picture', async () => {
    const w = world({ daemon: 'never answers' });
    await w.press();
    await w.time.advance(1000);

    expect(w.shown()).toEqual([STARTING]);
    expect(w.asks).toEqual([]);
  });

  it.each(['starting', 'restarting'] as const)('a daemon %s is no failed daemon', async (state) => {
    const down = { state, elapsedSec: 3, attempt: null, of: null } as const;
    const w = world({ daemon: { kind: 'failed', reason: 'it is starting', daemon: down } });
    await w.press();

    expect(w.shown()).toEqual([STARTING]);
  });

  it('with the switch off the screen key is not for registering, every other key is', () => {
    expect(world({ switch: 'off' }).price.isOff(ALT_G)).toBe(true);
    expect(world({ switch: 'off' }).price.isOff(PRICE_KEY)).toBe(false);
    expect(world().price.isOff(ALT_G)).toBe(false);
  });

  it('a clear the page never got is asked again at the next press, so one lost event does not end the key', async () => {
    const w = world({ page: 'silent' });
    await showOne(w, 'one');
    await w.press();
    await w.time.advance(500);
    await w.press();
    expect(w.sent.at(-1)).toEqual({ kind: 'clear', seq: 2 });

    w.page.confirm({ seq: 2 });
    await flush();
    expect(w.asks).toHaveLength(2);
  });

  it('a daemon that hangs is a plain reason after 4000 ms, and its read is ended (R20)', async () => {
    const w = world();
    await w.press();
    await w.time.advance(3999);
    expect(w.shown()).toEqual([]);
    await w.time.advance(1);

    expect(w.shown()).toEqual(['not sure: the screen reader gave no answer in time']);
    expect(w.asks[0]?.gone.aborted).toBe(true);
  });

  it.each([
    [
      'does not run',
      { kind: 'failed', reason: 'port 17860 is taken' },
      'not sure: the daemon is not running: port 17860 is taken',
    ],
    [
      'has no such hop',
      { kind: 'running', client: { price: unused, status: unused } },
      'not sure: the daemon does not answer',
    ],
  ] as const)('a daemon that %s is a plain reason', async (_what, daemon, text) => {
    const w = world({ daemon });
    await w.press();

    expect(w.shown()).toEqual([text]);
  });

  it.each([
    [
      'a refusal',
      reply({ ok: false }, 404),
      'not sure: the daemon refused the read (404)',
    ] as const,
    ['a broken body', reply({ kind: 'list' }), 'not sure: the daemon refused the read (200)'],
    [
      'a closed connection',
      { kind: 'unreachable', cause: 'ECONNRESET' },
      'not sure: the daemon does not answer',
    ] as const,
  ])('%s in place of an answer is a plain reason', async (_what, answer, text) => {
    const w = world();
    await w.press();
    w.asks[0]?.answer(answer);
    await flush();

    expect(w.shown()).toEqual([text]);
  });

  it('shows a list at once, asks its gems all together at the quick door, and shows each reply as it comes (R26, AC18)', async () => {
    const w = world();
    await w.press();
    w.asks[0]?.answer(reply(gemList()));
    await flush();
    expect(w.shown()).toEqual(['list']);
    expect(w.gemAsks.map(({ body, caller }) => [body, caller])).toEqual(
      GEMS.map((name) => [
        JSON.stringify({ game: 'poe2', itemText: `the text of ${name}`, unit: 'exalted' }),
        'quick',
      ]),
    );

    for (const ask of w.gemAsks) {
      ask.answer(reply({}, 500));
      await flush();
    }
    expect(w.shown()).toEqual(['list', 'list', 'list']);
    expect(w.sent.at(-1)).toMatchObject({
      view: { answer: { best: { row: 0, mark: 'best' }, unpriced: 2 } },
    });
  });

  it('each price lands on the row of its own gem, whichever reply comes first (R26, AC18)', async () => {
    const w = world();
    await w.press();
    w.asks[0]?.answer(reply(gemList()));
    await flush();
    w.gemAsks[1]?.answer(reply(gemAnswer(7)));
    await flush();
    w.gemAsks[0]?.answer(reply(gemAnswer(3)));
    await flush();

    const rows = [
      { item: { name: 'Mind Rune', price: { chaos: 1 } } },
      { item: { name: 'Rain of Blades', price: { chaos: 3 } } },
      { item: { name: 'Hollow Shell', price: { chaos: 7 } } },
    ];
    expect(w.sent.at(-1)).toMatchObject({ view: { answer: { rows } } });
  });

  it('the labels stay while a gem waits, the 20 s of nothing new start with the last reply (R26)', async () => {
    const w = world();
    await w.press();
    w.asks[0]?.answer(reply(gemList()));
    await flush();
    w.gemAsks[0]?.answer(reply({}, 500));
    await flush();
    await w.time.advance(35_000);
    expect(w.sent.map(({ kind }) => kind)).toEqual(['show', 'show']);
    expect(w.gemAsks[1]?.gone.aborted).toBe(false);

    w.gemAsks[1]?.answer(reply({}, 500));
    await flush();
    await w.time.advance(19_999);
    expect(w.sent.at(-1)?.kind).toBe('show');
    await w.time.advance(1);
    expect(w.sent.at(-1)?.kind).toBe('clear');
  });

  it.each([
    ['Esc', async (w: World) => Promise.resolve(w.heard.get('keydown')?.({ keycode: 1 }))],
    ['a new press', async (w: World) => w.press()],
    ['a daemon silent for 90 s', async (w: World) => w.time.advance(90_000)],
  ])(
    '%s ends the asks of the gems that still wait, and a late price draws nothing (R26, AC18)',
    async (_what, leave) => {
      const w = world();
      await w.press();
      w.asks[0]?.answer(reply(gemList()));
      await flush();
      w.gemAsks[0]?.answer(reply({}, 500));
      await flush();
      await leave(w);

      expect(w.gemAsks[1]?.gone.aborted).toBe(true);
      w.gemAsks[1]?.answer(reply({}, 500));
      await flush();
      expect(w.shown()).toEqual(['list', 'list']);
      expect(w.sent.at(-1)?.kind).toBe('clear');
    },
  );

  it('logs what was decided and no text of the screen (R23)', async () => {
    const w = world();
    await showOne(w, '@SomePlayer hi');

    expect(w.lines).toEqual(['ew: screen price -> not sure: no reward list on the screen']);
  });
});
