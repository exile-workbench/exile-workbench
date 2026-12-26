// @layer unit. (S24 R20 amended): the first start with no choice file, no flag and no single game running
// runs poe1 and asks PoE1 or PoE2 once after ready; the answer is the choice, PoE2 relaunches through the tray's switch,
// a closed box keeps poe1. A choice file on disk never asks. Fake Electron app, open windows, disk and question.
import { afterEach, describe, expect, it } from 'vitest';
import { buildHostConfig, currentProfile, fixProfile, type GameProfile } from '../host-config.ts';
import { choicePathOf } from './choice.ts';
import type { OpenWindow } from './detect.ts';
import { memoryDisk } from './memory-disk.testkit.ts';
import { gameOfAnswer, createLineSink, takeProfile } from './start-choice.ts';

const DATA = 'C:\\data\\ExileWorkbench';
const CHOICE = choicePathOf(DATA);

const unread = (): never => {
  throw new Error('not used by the choice');
};

/** One start over fakes: `answer` is what the question answers, a rejection a question that failed. */
const startWith = (options: {
  readonly answer: () => Promise<GameProfile | null>;
  readonly files?: Map<string, string>;
  /** The overlay's quit began before the answer (APT's will-quit ran ew.quit). */
  readonly quitting?: true;
  /** The open windows the start reads; none by default. */
  readonly windows?: readonly OpenWindow[];
}) => {
  const files = options.files ?? new Map<string, string>();
  const events: string[] = [];
  const lines: string[] = [];
  const sink = createLineSink();
  sink.attach((line) => lines.push(line));
  const ready = Promise.withResolvers<undefined>();
  const taken = takeProfile({
    host: {
      app: {
        getPath: () => 'C:\\Roaming',
        setPath: (name) => events.push(`setPath ${name}`),
        exit: unread,
        relaunch: (relaunched) => events.push(`relaunch ${relaunched?.args?.join(' ') ?? ''}`),
        quit: () => events.push('quit'),
        whenReady: async () => ready.promise,
      },
      showNotice: unread,
    },
    ports: {
      args: ['main.js'],
      windows: () => ({ ok: true, value: options.windows ?? [] }),
      disk: memoryDisk(files),
      processes: unread,
      askGame: async () => {
        events.push('asked');
        return options.answer();
      },
    },
    dataDir: DATA,
    sink,
    quitting: () => options.quitting === true,
  });
  const beforeReady = { events: [...events], choice: files.get(CHOICE) ?? null };
  const settled = async (): Promise<void> => {
    ready.resolve(undefined);
    await taken?.asked;
  };
  return { files, events, lines, beforeReady, settled, taken };
};

afterEach(() => {
  fixProfile('poe2');
});

describe('the window title the start hands the host', () => {
  const poe2Row = (title: string) => [{ image: 'PathOfExileSteam.exe', title }] as const;

  it('a PoE2 window titled with a suffix runs poe2 and the host attaches to that full title, logged once', () => {
    const start = startWith({ answer: unread, windows: poe2Row('Path of Exile 2 (1.0.0)') });

    expect([currentProfile(), start.taken?.windowTitle]).toEqual([
      'poe2',
      'Path of Exile 2 (1.0.0)',
    ]);
    expect(
      buildHostConfig({}, { documents: 'C:\\Docs' }, start.taken?.windowTitle).windowTitle,
    ).toBe('Path of Exile 2 (1.0.0)');
    expect(start.lines).toContain(
      'game-choice: the poe2 window is titled "Path of Exile 2 (1.0.0)": the overlay attaches to that title',
    );
  });

  it('the plain title keeps the default and logs no title line, as today', () => {
    const start = startWith({ answer: unread, windows: poe2Row('Path of Exile 2') });

    expect(currentProfile()).toBe('poe2');
    expect(
      buildHostConfig({}, { documents: 'C:\\Docs' }, start.taken?.windowTitle).windowTitle,
    ).toBe('Path of Exile 2');
    expect(start.lines.filter((l) => l.includes('window is titled'))).toEqual([]);
  });

  it('no window of the chosen game answers no title: an Explorer folder named like the game is not one', () => {
    const start = startWith({
      answer: unread,
      files: new Map([[CHOICE, '{"v":1,"game":"poe2"}\n']]),
      windows: [{ image: 'explorer.exe', title: 'Path of Exile 2' }],
    });

    expect([currentProfile(), start.taken?.windowTitle]).toEqual(['poe2', null]);
  });
});

describe('the first start asks PoE1 or PoE2 once', () => {
  it('with no choice file and no game running it runs poe1 with no write and no question before ready, and a PoE2 answer writes poe2 and relaunches with --game=poe2 through the switch', async () => {
    const start = startWith({ answer: async () => Promise.resolve('poe2') });

    expect([currentProfile(), start.beforeReady]).toEqual([
      'poe1',
      { events: ['setPath userData'], choice: null },
    ]);
    await start.settled();

    expect(start.events).toEqual([
      'setPath userData',
      'asked',
      'relaunch main.js --game=poe2',
      'quit',
    ]);
    expect(start.files.get(CHOICE)).toBe('{"v":1,"game":"poe2"}\n');
    expect(start.lines).toContain('game-choice: asked PoE1 or PoE2: poe2, switching');
  });

  it('a PoE1 answer writes poe1 and stays, a closed box writes poe1 and says so, a failed question writes nothing so the next start asks again', async () => {
    const poe1 = startWith({ answer: async () => Promise.resolve('poe1') });
    const closed = startWith({ answer: async () => Promise.resolve(null) });
    const failed = startWith({ answer: async () => Promise.reject(new Error('no dialog')) });

    await Promise.all([poe1.settled(), closed.settled(), failed.settled()]);

    expect([poe1, closed, failed].map((s) => [s.files.get(CHOICE), s.events.at(-1)])).toEqual([
      ['{"v":1,"game":"poe1"}\n', 'asked'],
      ['{"v":1,"game":"poe1"}\n', 'asked'],
      [undefined, 'asked'],
    ]);
    expect([poe1.lines.at(-1), closed.lines.at(-1), failed.lines.at(-1)]).toEqual([
      'game-choice: asked PoE1 or PoE2: poe1',
      'game-choice: the PoE1 or PoE2 question was closed: keeping poe1',
      'game-choice: the PoE1 or PoE2 question failed, poe1 for this start, nothing written so the next start asks again: no dialog',
    ]);
  });

  it('review W1: a PoE2 answer after the quit began writes poe2 but neither relaunches nor quits again', async () => {
    const late = startWith({ answer: async () => Promise.resolve('poe2'), quitting: true });

    await late.settled();

    expect(late.events).toEqual(['setPath userData', 'asked']);
    expect(late.files.get(CHOICE)).toBe('{"v":1,"game":"poe2"}\n');
    expect(late.lines.at(-1)).toBe(
      'game-choice: asked PoE1 or PoE2: poe2, the overlay is quitting: no switch',
    );
  });

  it('a choice file on disk, even an unreadable one, never asks and keeps its game', async () => {
    const poe2 = startWith({
      answer: unread,
      files: new Map([[CHOICE, '{"v":1,"game":"poe2"}\n']]),
    });
    const broken = startWith({ answer: unread, files: new Map([[CHOICE, 'not json']]) });

    await Promise.all([poe2.settled(), broken.settled()]);

    expect([poe2.taken?.asked, broken.taken?.asked]).toEqual([null, null]);
    expect([poe2.events.includes('asked'), broken.events.includes('asked')]).toEqual([
      false,
      false,
    ]);
    expect(broken.files.get(CHOICE)).toBe('{"v":1,"game":"poe1"}\n');
  });

  it('the box answers poe1 for its first button, poe2 for its second, and closed for its cancel id', () => {
    expect([gameOfAnswer(0), gameOfAnswer(1), gameOfAnswer(2)]).toEqual(['poe1', 'poe2', null]);
  });
});
