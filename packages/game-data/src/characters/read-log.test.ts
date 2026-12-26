// @layer unit. S48 R37, D-S48-20, D-S48-21 / AC37, AC38: what is kept of the client log's lines, and a file that grows, is cut, is replaced or ends inside a line or a letter.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { parseJson } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { LogStateSchema, NOTHING_READ, readClientLog, type LogState } from './read-log.ts';
import { MAX_SEEN } from './seen.ts';

const DAY = '2026/12/19';
const at = (time: string): number => {
  const [hour = 0, minute = 0, second = 0] = time.split(':').map(Number);
  return new Date(2026, 11, 19, hour, minute, second).getTime();
};
const line = (time: string, text: string): string =>
  `${DAY} ${time} 296338718 3ef23181 [INFO Client 4760] ${text}\r\n`;
const level = (time: string, name: string, ...[of, to]: readonly [string, number]): string =>
  line(time, `: ${name} (${of}) is now level ${String(to)}`);

/** Runs a full garbage collection and answers the bytes still held: strings outside the heap too, the file's own buffers not. */
const bytesHeld = async (): Promise<number> => {
  setFlagsFromString('--expose-gc');
  const gc: unknown = runInNewContext('gc');
  if (typeof gc !== 'function') {
    throw new Error('this Node has no gc to call');
  }
  // Async: a collection called from the test itself finds dead values on the stack and keeps them.
  await Reflect.apply(gc, undefined, [{ type: 'major', execution: 'async' }]);
  const { heapUsed, external, arrayBuffers } = process.memoryUsage();
  return heapUsed + external - arrayBuffers;
};

// The worker is shared: the next file gets it without the flag.
afterEach(() => {
  setFlagsFromString('--no-expose-gc');
});

const OPENING = `2026/05/31 14:02:09 ***** LOG FILE OPENING *****\r\n`;

/** A file that can grow and change, with every range that was read of it. */
const logOf = (start: string) => {
  const file = { bytes: Buffer.from(start) };
  const reads: (readonly [number, number])[] = [];
  const read = async (
    held: LogState,
    o: { readonly chunkBytes?: number; readonly signal?: AbortSignal } = {},
  ): Promise<LogState> =>
    readClientLog(held, {
      path: 'Client.txt',
      signal: o.signal ?? new AbortController().signal,
      ...(o.chunkBytes === undefined ? {} : { chunkBytes: o.chunkBytes }),
      files: {
        fileSize: async () => Promise.resolve(file.bytes.length),
        readRange: async (_, from, length) => {
          reads.push([from, length]);
          return Promise.resolve(file.bytes.subarray(from, from + length));
        },
      },
    });
  return {
    read,
    reads,
    size: () => file.bytes.length,
    add: (more: string | Uint8Array) => {
      file.bytes = Buffer.concat([file.bytes, Buffer.from(more)]);
    },
    replace: (text: string) => {
      file.bytes = Buffer.from(text);
    },
  };
};

const brief = ({ seen }: LogState) =>
  seen.map((c) => [c.name, c.class, c.level, c.league ?? null, c.seenAtMs]);

const seenOf = async (text: string) => brief(await logOf(text).read(NOTHING_READ));

describe('the lines of the client log (AC37)', () => {
  it('a level, a death, a suicide and the answer of /whois give name, class, level, league and time', async () => {
    const seen = await seenOf(
      OPENING +
        level('10:00:00', 'Character1', 'Gemling Legionnaire', 41) +
        level('10:01:00', 'Персонаж', 'Witch', 2) +
        level('10:02:00', '캐릭터_2', 'Huntress', 3) +
        line('10:03:00', ': Character1 has been slain.') +
        line('10:04:00', ': Персонаж has committed suicide.') +
        line(
          '10:05:00',
          ': Other1 is a level 12 Sorceress in the Rise of the Abyssal league and is currently playing in Mud Burrow.',
        ),
    );
    expect(seen).toEqual([
      ['캐릭터_2', 'Huntress', 3, null, at('10:02:00')],
      ['Character1', 'Gemling Legionnaire', 41, null, at('10:03:00')],
      ['Персонаж', 'Witch', 2, null, at('10:04:00')],
      ['Other1', 'Sorceress', 12, 'Rise of the Abyssal', at('10:05:00')],
    ]);
  });

  it('a chat line that quotes a system line, a broken name, a level no game has and a death of nobody known give nothing', async () => {
    const quoted = ': Character1 (Witch) is now level 5';
    const cut = Buffer.from(level('10:00:00', 'Ж', 'Witch', 5));
    const log = logOf(
      [
        line('10:00:00', `Player1${quoted}`),
        line('10:00:00', `#Player1: ${quoted}`),
        line('10:00:00', `@From Player1: hi\u2028${DAY} 10:00:00 1 a [INFO Client 1] ${quoted}`),
        line('10:00:00', `<TAG> Player1: ] ${quoted}`),
        level('10:00:00', 'Character1', 'Witch', 101),
        level('10:00:00', 'Character1', 'Witch', 0),
        line('10:00:00', ': The Executioner has been slain.'),
        line('10:00:00', ': Stranger has been slain.'),
        line('10:00:00', ': AFK mode is now ON. Autoreply "This player is AFK."'),
      ].join(''),
    );
    const letter = cut.indexOf(Buffer.from('Ж'));
    log.add(Buffer.concat([cut.subarray(0, letter), cut.subarray(letter + 1)]));
    const state = await log.read(NOTHING_READ);
    expect([state.seen, state.offset]).toEqual([[], log.size()]);
  });

  it('keeps nothing of a line but those words', async () => {
    const state = await logOf(
      line('10:00:00', '@From Player1: a secret') + level('10:01:00', 'Character1', 'Witch', 5),
    ).read(NOTHING_READ);
    const text = JSON.stringify(state);
    expect(parseJson(text, LogStateSchema, 'a state')).toEqual({ ok: true, value: state });
    for (const word of ['secret', 'Player1', 'INFO', 'is now level']) {
      expect(text).not.toContain(word);
    }
  });

  it('an ascended character stays one, with its league; a lower level is a new one that starts anew', async () => {
    const played =
      line(
        '10:00:00',
        ': Character1 is a level 30 Sorceress in the Dawn league and is currently x',
      ) + level('10:01:00', 'Character1', 'Stormweaver', 31);
    const { seen } = await logOf(played).read(NOTHING_READ);
    expect(seen).toEqual([
      {
        ...{ name: 'Character1', class: 'Stormweaver', level: 31, league: 'Dawn' },
        seenAtMs: at('10:01:00'),
        first: { atMs: at('10:00:00'), level: 30, class: 'Sorceress' },
      },
    ]);

    const again = await logOf(played + level('10:02:00', 'Character1', 'Monk', 2)).read(
      NOTHING_READ,
    );
    expect(again.seen).toEqual([
      {
        ...{ name: 'Character1', class: 'Monk', level: 2, seenAtMs: at('10:02:00') },
        first: { atMs: at('10:02:00'), level: 2, class: 'Monk' },
      },
    ]);
  });

  it('a death moves the time it was seen and keeps the time its level was told', async () => {
    const text = level('10:00:00', 'Character1', 'Witch', 5);
    const deaths = [1, 2].map((n) => line(`10:0${String(n)}:00`, ': Character1 has been slain.'));
    const { seen } = await logOf(text + deaths.join('')).read(NOTHING_READ);
    expect(seen).toMatchObject([{ seenAtMs: at('10:02:00'), levelAtMs: at('10:00:00') }]);
  });

  // Also the hour that comes twice in autumn: the stamps tell no zone, so its second run looks like a clock set back.
  it('goes by the order of the lines when the clock was set back', async () => {
    const log = logOf(level('12:00:00', 'Character1', 'Witch', 8));
    const before = await log.read(NOTHING_READ);
    log.add(level('09:00:00', 'Character1', 'Witch', 9));
    expect(brief(await log.read(before))).toEqual([
      ['Character1', 'Witch', 9, null, at('09:00:00')],
    ]);
  });

  it('keeps the last seen ones alone once there are too many', async () => {
    const names = Array.from({ length: MAX_SEEN + 1 }, (_, i) => `Character${String(i)}`);
    const state = await logOf(
      names.map((name) => level('10:00:00', name, 'Witch', 5)).join('') +
        line('10:00:01', ': Character0 has been slain.'),
    ).read(NOTHING_READ);
    const kept = state.seen.map(({ name }) => name);
    expect([kept.length, kept.includes('Character1'), kept.at(-1)]).toEqual([
      MAX_SEEN,
      false,
      'Character0',
    ]);
  });
});

describe('the file of the client log (AC38)', () => {
  const first = OPENING + level('10:00:00', 'Character1', 'Witch', 5);

  it('reads only what was added, a line cut in two once its end came, inside a letter too', async () => {
    const log = logOf(first);
    const before = await log.read(NOTHING_READ);
    const more = Buffer.from(level('10:01:00', 'Персонаж', 'Monk', 7));
    const middle = more.indexOf(Buffer.from('П')) + 1;
    log.add(more.subarray(0, middle));
    const half = await log.read(before);
    expect(half).toEqual(before);

    log.add(more.subarray(middle));
    log.reads.length = 0;
    const whole = await log.read(half);
    expect(brief(whole).at(-1)).toEqual(['Персонаж', 'Monk', 7, null, at('10:01:00')]);
    // The file's first bytes, then the tail alone.
    expect(log.reads).toEqual([
      [0, before.head?.length],
      [before.offset, more.length],
    ]);
  });

  it('reads a file of many chunks as one of one chunk, and passes over a line longer than a chunk', async () => {
    const text =
      first +
      line('10:00:30', `Player1: ${'x'.repeat(2000)}`) +
      Array.from({ length: 50 }, (_, i) =>
        level('10:01:00', `Персонаж${String(i)}`, 'Monk', 7),
      ).join('');
    const whole = await logOf(text).read(NOTHING_READ);
    expect(whole.seen).toHaveLength(51);
    expect(await logOf(text).read(NOTHING_READ, { chunkBytes: 700 })).toEqual(whole);
  });

  it('a log that lost its start takes no line twice: the old levels make no new character', async () => {
    const tail =
      level('10:01:00', 'Character1', 'Witch', 6) + level('10:02:00', 'Character1', 'Witch', 7);
    const log = logOf(first + tail);
    const before = await log.read(NOTHING_READ);
    log.replace(tail + level('10:03:00', 'Character1', 'Witch', 8));
    const after = await log.read(before);
    expect(after.seen).toEqual([
      {
        ...{ name: 'Character1', class: 'Witch', level: 8, seenAtMs: at('10:03:00') },
        first: { atMs: at('10:00:00'), level: 5, class: 'Witch' },
      },
    ]);
    expect(after.offset).toBe(log.size());
  });

  it('a trimmed log met half-written takes none of the rest twice, whatever the clock did before', async () => {
    const tail =
      level('12:00:00', 'Character1', 'Witch', 6) +
      level('09:00:00', 'Character1', 'Witch', 7) +
      level('09:01:00', 'Character1', 'Witch', 8);
    const log = logOf(first + tail);
    const before = await log.read(NOTHING_READ);
    const half = tail.indexOf('\n') + 1;
    log.replace(tail.slice(0, half));
    const between = await log.read(before);
    log.add(tail.slice(half));
    // The state goes through the store, as over a restart.
    const stored = parseJson(JSON.stringify(between), LogStateSchema, 'a state');
    const after = await log.read(stored.ok ? stored.value : NOTHING_READ);
    expect(after.seen).toEqual(before.seen);

    log.add(level('12:30:00', 'Character1', 'Witch', 9));
    const past = await log.read(after);
    log.add(level('09:30:00', 'Character1', 'Witch', 10));
    expect(brief(await log.read(past))).toEqual([
      ['Character1', 'Witch', 10, null, at('09:30:00')],
    ]);
  });

  it('a new log in its place is read from its start, also once it outgrew the old one, and the held ones stay', async () => {
    for (const filler of ['', line('11:00:00', `Player1: ${'x'.repeat(900)}`)]) {
      const log = logOf(first);
      const before = await log.read(NOTHING_READ);
      log.replace(
        `2026/12/19 11:00:00 ***** LOG FILE OPENING *****\r\n` +
          level('11:00:01', 'Character2', 'Monk', 2) +
          filler,
      );
      expect(brief(await log.read(before))).toEqual([
        ['Character1', 'Witch', 5, null, at('10:00:00')],
        ['Character2', 'Monk', 2, null, at('11:00:01')],
      ]);
    }
  });

  it('an emptied log keeps what is held and is read from its start as it fills', async () => {
    const log = logOf(first);
    const before = await log.read(NOTHING_READ);
    log.replace('');
    const empty = await log.read(before);
    expect([empty.seen, empty.offset, empty.head]).toEqual([before.seen, 0, null]);
    log.add(level('11:00:00', 'Character1', 'Witch', 6));
    expect(brief(await log.read(empty))).toEqual([
      ['Character1', 'Witch', 6, null, at('11:00:00')],
    ]);
  });

  it('holds none of the text it read once its facts are kept', async () => {
    const chunkBytes = 262_144;
    const chunkOf = (i: number): string => {
      const told = line(
        '10:00:00',
        `: Character_of_mine_${String(i)} is a level 5 Gemling Legionnaire in the Rise of the Abyssal league and is currently x`,
      );
      return `${told}${'x'.repeat(chunkBytes - told.length - 1)}\n`;
    };
    const log = logOf('');
    for (let i = 0; i < 16; i += 1) {
      log.add(chunkOf(i));
    }
    const before = await bytesHeld();
    const state = await log.read(NOTHING_READ, { chunkBytes });
    const held = (await bytesHeld()) - before;

    expect(state.seen).toHaveLength(16);
    // Names kept as slices of their chunks hold all 16 chunks; the last line alone may stay with the regular expressions.
    expect(held).toBeLessThan(4 * chunkBytes);
  });

  it('stops at its signal', async () => {
    const gone = AbortSignal.abort(new Error('stopped'));
    await expect(logOf(first).read(NOTHING_READ, { signal: gone })).rejects.toThrow('stopped');
  });
});
