// @layer module. The vision module over a scripted program: priced lists and items, the reads that end early, the program that does not work, and what the log may hold.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineModule } from '../../define-module.ts';
import { registerModules, type RegistryRow } from '../../modules.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { visionModule } from './index.ts';
import { answered, reading, rowsOf } from './answers.testkit.ts';
import {
  DONE,
  printed,
  printedCard,
  printedList,
  programFiles,
  scriptedProgram,
  visionRigs,
} from './vision.testkit.ts';

const TEN_ROWS = [
  '1x Rune of Vitality',
  '3x Rune of Reach',
  '1x Ward Rune',
  '2x Orb of Alchemy',
  '1x Chaos Orb',
  '1x Rune of Reach',
  '9x Orb of Alchemy',
  '1x Rune of Nowhere',
  '4x Chaos Orb',
  '1x Rune of Reach',
] as const;

describe('POST /vision/read', () => {
  const { start, stopAll } = visionRigs();
  afterEach(stopAll);

  it('prices a list of 10 rows whole, marks the dearest of the rows read and spends nothing (AC2, AC9)', async () => {
    const rig = await start();
    const answer = await answered(rig, printedList(TEN_ROWS));

    expect(rowsOf(answer)).toEqual([
      [1, 'Rune of Vitality', 10],
      [3, 'Rune of Reach', 12],
      [1, 'Ward Rune', 'no price known'],
      [2, 'Orb of Alchemy', 0.8],
      [1, 'Chaos Orb', 1],
      [1, 'Rune of Reach', 4],
      [9, 'Orb of Alchemy', 3.6],
      [1, '?', null],
      [4, 'Chaos Orb', 4],
      [1, 'Rune of Reach', 4],
    ]);
    expect(answer).toMatchObject({ best: { row: 1, mark: 'best of the rows read' }, unpriced: 2 });
    expect(rig.spent.trade).toBe(0);
    expect(rig.program.reads().map(({ args }) => args)).toEqual([['--game', 'poe2']]);
  });

  it('marks `best` when every row was read, and counts the rows with no price', async () => {
    const rig = await start();

    expect(await answered(rig, printedList(TEN_ROWS.slice(0, 3)))).toMatchObject({
      best: { row: 1, mark: 'best' },
      unpriced: 1,
    });
    expect(await answered(rig, printedList(['1x Ward Rune', '2x Ward Rune']))).toMatchObject({
      best: null,
      unpriced: 2,
    });
    const [first = '', , ...rest] = printedList(TEN_ROWS.slice(0, 4));
    expect(await answered(rig, [first, ...rest])).toMatchObject({
      best: { row: 0, mark: 'best of the rows read' },
      unpriced: 1,
    });
  });

  it.each([
    ['poe1', 3],
    ['poe2', 20],
  ] as const)(
    '%s: a unique carries the price of its name and the rolls warning (R16)',
    async (game, chaos) => {
      const rig = await start();

      expect(await answered(rig, printedCard('BLOODPLAY', 'STILETTO'), { game })).toMatchObject({
        kind: 'item',
        name: 'Bloodplay',
        read: 'BLOODPLAY',
        price: { chaos },
        why: null,
        warnings: ['by name: its rolls were not read'],
      });
    },
  );

  it('poe2: a unique poe.ninja prices on another base only has no price, and the answer names that base', async () => {
    const rig = await start();

    expect(await answered(rig, printedCard('CARNAGE HEART', 'STILETTO'))).toMatchObject({
      name: 'Carnage Heart',
      price: null,
      why: 'poe.ninja prices it on Onyx Amulet only',
    });
  });

  it.each(['poe1', 'poe2'] as const)(
    "%s: a Replica with no line of its own has no price, never its original's (AC10)",
    async (game) => {
      const rig = await start();

      expect(
        await answered(rig, printedCard('REPLICA BLOODPLAY', 'STILETTO'), { game }),
      ).toMatchObject({
        kind: 'item',
        name: 'Replica Bloodplay',
        price: null,
        why: 'no price known',
      });
    },
  );

  it('names the exalted of a PoE2 price, the price window has it as a unit, and none of a PoE1 price (R15)', async () => {
    const rig = await start();
    const list = await answered(rig, printedList(TEN_ROWS.slice(0, 2)));
    const one = await answered(rig, printedCard('BLOODPLAY', 'STILETTO'));
    const poe1 = await answered(rig, printedCard('BLOODPLAY', 'STILETTO'), { game: 'poe1' });

    // 200 chaos and 400 exalted to the divine: a chaos is two exalted.
    expect(list).toMatchObject({
      rows: [{ item: { price: { exalted: 20 } } }, { item: { price: { exalted: 8 } } }],
    });
    expect(one).toMatchObject({ price: { chaos: 20, exalted: 40 } });
    expect(poe1).not.toHaveProperty('price.exalted');
  });

  it('prices PoE1 currency from its own pass', async () => {
    const rig = await start();

    expect(
      await answered(rig, printedCard('ORB OF FUSING', 'STACK SIZE: 1/20'), { game: 'poe1' }),
    ).toMatchObject({ name: 'Orb of Fusing', price: { chaos: 0.5, divine: 0.0025 } });
  });

  it('answers a refusal in plain words with the text that was read (R10, R14)', async () => {
    const rig = await start();

    expect(await answered(rig, printedCard('ORB OF NOWHERE', 'STACK SIZE: 1/20'))).toEqual({
      kind: 'not-sure',
      game: 'poe2',
      reason: 'not-known',
      text: 'not sure: the name is not in the item data',
      read: 'ORB OF NOWHERE',
    });
  });

  it('ends the older read when a second one comes: only the second is answered, one child is left (AC8)', async () => {
    const rig = await start();
    const first = await reading(rig);
    const second = await reading(rig);

    expect(await first.answer).toMatchObject({ kind: 'not-sure', reason: 'replaced' });
    expect(rig.program.alive()).toBe(1);
    second.program?.print(printedList(TEN_ROWS));
    expect((await second.answer).kind).toBe('list');
    expect(rig.program.alive()).toBe(0);
  });

  it('ends the child when the caller hangs up (AC7)', async () => {
    const rig = await start({ listen: true });
    const caller = await rig.leaver();
    await vi.waitFor(() => {
      expect(rig.program.reads()).toHaveLength(1);
    });
    expect(rig.program.alive()).toBe(1);
    caller.abort();
    await vi.waitFor(() => {
      expect(rig.program.alive()).toBe(0);
    });
  });

  it('ends the child at the stop of the daemon', async () => {
    const rig = await start();
    const { answer } = await reading(rig);
    await rig.stop();

    expect(rig.program.alive()).toBe(0);
    expect(await answer).toMatchObject({ kind: 'not-sure' });
  });

  it('ends a program that hangs after 3000 ms (AC13)', async () => {
    const rig = await start();
    const { answer } = await reading(rig);
    await rig.time.advance(2999);
    expect(rig.program.alive()).toBe(1);
    await rig.time.advance(1);

    expect(rig.program.alive()).toBe(0);
    expect(await answer).toMatchObject({ kind: 'not-sure', reason: 'timed-out' });
  });

  it.each([
    ['a line of no contract', { lines: ['not json', DONE], code: 0 }, 'reader-failed'],
    ['no end', { lines: [printed('1x Ward Rune', 500, 200)], code: 0 }, 'reader-failed'],
    ['two ends', { lines: [DONE, DONE], code: 0 }, 'reader-failed'],
    ['an end and a failed exit', { lines: [DONE], code: 3 }, 'reader-failed'],
    ['nothing', { lines: [], code: 0 }, 'reader-failed'],
    [
      'too much',
      { lines: [printed('x'.repeat(2 ** 20), 500, 200), DONE], code: 0 },
      'reader-failed',
    ],
    [
      'its own failure',
      { lines: ['{"error":"capture-failed","detail":"no picture"}'], code: 2 },
      'reader-failed',
    ],
    [
      'a flat picture',
      { lines: ['{"error":"bad-picture","detail":"flat"}'], code: 1 },
      'bad-picture',
    ],
    [
      'another window in front',
      { lines: ['{"error":"not-in-front","detail":"x"}'], code: 1 },
      'not-in-front',
    ],
  ])('a program that prints %s is a "not sure" (AC13)', async (_what, output, reason) => {
    const rig = await start();
    const { answer, program } = await reading(rig);
    program?.print(output.lines, output.code);

    expect(await answer).toMatchObject({ kind: 'not-sure', reason, read: null });
  });

  it.each([
    ['the exe is missing', { exe: null }, 'ew-vision.exe cannot be read: ENOENT'],
    ['its hash file is missing', { hash: null }, 'ew-vision.sha256 cannot be read: ENOENT'],
    [
      'its hash differs',
      { hash: 'b'.repeat(64) },
      'ew-vision.exe is not the file ew-vision.sha256 names',
    ],
  ] as const)(
    'is off with its reason and starts no child when %s (AC13)',
    async (_what, files, why) => {
      const rig = await start({ files: programFiles(files) });

      expect(rig.off).toEqual([why]);
      expect(await rig.ask()).toMatchObject({
        reason: 'off',
        text: `not sure: reading prices from the screen is off (${why})`,
      });
      expect(rig.program.reads()).toEqual([]);
    },
  );

  it('is off until Configure switches it on', async () => {
    const rig = await start({ settings: {} });

    expect(rig.off).toEqual(['switched off in Configure']);
    expect(await rig.ask()).toMatchObject({ kind: 'not-sure', reason: 'off' });
  });

  it('goes off after the start when the PC has no English recogniser (R8)', async () => {
    const program = scriptedProgram(['{"error":"no-english-ocr","detail":"add English"}']);
    const rig = await start({ program });
    await vi.waitFor(() => {
      expect(rig.off).toEqual(['no-english-ocr: add English']);
    });

    expect(await rig.ask()).toMatchObject({ kind: 'not-sure', reason: 'off' });
    expect(rig.program.reads()).toEqual([]);
  });

  it.each([
    ['a "not sure"', [printed('SOMETHING ELSE', 500, 500), DONE], 'keep\n'],
    ['a flat picture', ['{"error":"bad-picture","detail":"flat"}'], 'keep\n'],
    ['a list with a row nobody could name', printedList(TEN_ROWS), 'keep\n'],
    [
      'a list whose rows are named or name no single item',
      printedList(['5x Random Currency', ...TEN_ROWS.slice(0, 7)]),
      'drop\n',
    ],
  ] as const)(
    'with the keeping on says its verdict on %s once, while the program waits (AC14)',
    async (_what, lines, verdict) => {
      const rig = await start({ settings: { enabled: true, keepUnsure: true } });
      const { answer, program } = await reading(rig);
      expect(program?.args).toEqual(['--game', 'poe2', '--keep-unsure', rig.dataDir]);
      program?.speak(lines.slice(0, -1));
      expect(program?.heard).toEqual([]);
      program?.speak(lines.slice(-1));
      expect(program?.heard).toEqual([verdict]);
      program?.print(verdict === 'keep\n' ? ['{"kept":true}'] : []);

      expect((await answer).kind).toBe(lines.length > 2 ? 'list' : 'not-sure');
      expect(program?.heard).toEqual([verdict]);
    },
  );

  it('a decision that throws while the program waits fails its own request and drops the picture', async () => {
    const rig = await start({
      settings: { enabled: true, keepUnsure: true },
      ninja: () => {
        throw new Error('no rates');
      },
    });
    const asked = rig.post({ game: 'poe2', cursor: { x: 0, y: 0 } });
    await vi.waitFor(() => {
      expect(rig.program.reads()).toHaveLength(1);
    });
    const [program] = rig.program.reads();
    program?.speak(printedList(TEN_ROWS));
    expect(program?.heard).toEqual(['drop\n']);
    program?.print([]);

    expect((await asked).statusCode).toBe(500);
  });

  it('keeps the decision when the program hangs after its verdict, and says in the log that the picture may be lost', async () => {
    const rig = await start({ settings: { enabled: true, keepUnsure: true } });
    const { answer, program } = await reading(rig);
    program?.speak([DONE]);
    await rig.time.advance(3000);

    expect(rig.program.alive()).toBe(0);
    expect(await answer).toMatchObject({ kind: 'not-sure', reason: 'no-list' });
    expect(rig.logged.join('')).toContain('vision.keep-failed');
  });

  it('keeps the answer when the picture could not be written, and says so in the log (R24)', async () => {
    const rig = await start({ settings: { enabled: true, keepUnsure: true } });
    const { answer, program } = await reading(rig);
    program?.speak([DONE]);
    program?.print(['{"error":"keep-failed","detail":"disk"}'], 2);

    expect(await answer).toMatchObject({ kind: 'not-sure', reason: 'no-list' });
    expect(rig.logged.join('')).toContain('vision.keep-failed');
  });

  it('gives the program no flag and no stdin with the keeping off (AC14)', async () => {
    const rig = await start();
    await answered(rig, [DONE]);

    expect(rig.program.reads()[0]).toMatchObject({ args: ['--game', 'poe2'], heard: null });
  });

  it('is refused for any Origin, a wrong body and no token (R21)', async () => {
    const rig = await start();
    const body = { game: 'poe2', cursor: { x: 0, y: 0 } } as const;

    expect((await rig.post(body, { origin: 'http://127.0.0.1:17863' })).statusCode).toBe(403);
    expect((await rig.post(body, { 'x-apt-token': 'no' })).statusCode).toBe(401);
    expect((await rig.post({ ...body, rect: [0, 0, 9, 9] })).statusCode).toBe(400);
    expect(rig.program.reads()).toEqual([]);
  });

  it('logs the decision, the score and the matched names, no other line of the screen (AC15)', async () => {
    const rig = await start();
    const chat = [printed('@SomePlayer hi', 300, 900), printed('wtb 1x Rune of Nowhere', 300, 940)];
    await answered(rig, [...chat, ...printedList(TEN_ROWS.slice(5))]);
    await answered(rig, [...chat, ...printedCard('ORB OF NOWHERE', 'STACK SIZE: 1/20')]);
    const log = rig.logged.join('');

    expect(log).toContain('"name":"Rune of Reach","score":100');
    expect(log).toContain('"reason":"not-known"');
    for (const other of ['SomePlayer', 'wtb', 'Nowhere', 'NOWHERE', 'STACK', 'CURIO']) {
      expect(log).not.toContain(other);
    }
  });
});

describe('the vision module in the registry (AC13)', () => {
  it('is off without its program, and the modules beside it start and answer as before', async () => {
    const stub = (name: string, url?: string) =>
      defineModule({
        name,
        dependsOn: [],
        optional: false,
        settings: z.strictObject({}),
        register: async (ctx) => {
          if (url !== undefined) {
            ctx.routes.post(url, () => ({ price: 1 }));
          }
          return Promise.resolve({});
        },
      });
    const modules = [
      stub('ninja'),
      stub('ninja-poe1'),
      stub('price', '/price'),
      visionModule,
      stub('after'),
    ];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));
    const context = testModuleContext('any');

    const run = await registerModules({
      modules,
      rows,
      contextFor: (name) => ({ ...context, name }),
      settingsFor: (name) => (name === 'vision' ? { enabled: true } : {}),
      onStop: () => undefined,
    });

    expect(run).toEqual({ ok: true, value: undefined });
    expect(rows.map(({ name, state }) => [name, state])).toEqual([
      ['ninja', 'ready'],
      ['ninja-poe1', 'ready'],
      ['price', 'ready'],
      ['vision', 'off'],
      ['after', 'ready'],
    ]);
    const price = await context.routes.inject({ method: 'POST', url: '/price', payload: {} });
    expect([price.statusCode, price.json()]).toEqual([200, { price: 1 }]);
    await context.routes.close();
  });
});
