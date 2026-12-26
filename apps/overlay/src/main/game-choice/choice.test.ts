// @layer unit. S24 R20, AC14: the last choice `<dataDir>\overlay-game.json` reads poe1 unless it holds poe2, and a write
// goes through a temp file renamed over it, so an interrupted write leaves the old file whole. In-memory fake disk.
import { describe, expect, it } from 'vitest';
import { choicePathOf, readChoice, writeChoice } from './choice.ts';
import { memoryDisk } from './memory-disk.testkit.ts';

const PATH = 'C:\\data\\ExileWorkbench\\overlay-game.json';

describe('choice file', () => {
  it('missing, a lone brace and poe3 read poe1, poe2 reads poe2, and a write interrupted after the temp file leaves the old file whole', () => {
    const cases = [
      [undefined, 'poe1'],
      ['{', 'poe1'],
      ['{"v":1,"game":"poe3"}', 'poe1'],
      ['{"v":1,"game":"poe2"}', 'poe2'],
    ] as const;
    for (const [text, want] of cases) {
      const files = new Map<string, string>(text === undefined ? [] : [[PATH, text]]);
      expect({ text, game: readChoice(PATH, memoryDisk(files)) }).toEqual({ text, game: want });
    }

    const files = new Map([[PATH, '{"v":1,"game":"poe2"}']]);

    const interrupted = writeChoice(PATH, 'poe1', memoryDisk(files, { failRename: true }));

    expect(interrupted.ok).toBe(false);
    expect(files.get(PATH)).toBe('{"v":1,"game":"poe2"}');
    expect(readChoice(PATH, memoryDisk(files))).toBe('poe2');
    expect([...files.keys()].filter((name) => name !== PATH)).toEqual([`${PATH}.tmp`]);
  });

  it('a whole write renames the temp file over the old one, which then reads the new game', () => {
    const files = new Map([[PATH, '{"v":1,"game":"poe2"}']]);

    const written = writeChoice(PATH, 'poe1', memoryDisk(files));

    expect(written).toEqual({ ok: true, value: undefined });
    expect([...files.entries()]).toEqual([[PATH, '{"v":1,"game":"poe1"}\n']]);
    expect(readChoice(PATH, memoryDisk(files))).toBe('poe1');
  });

  it('the file sits in the data folder as overlay-game.json', () => {
    expect(choicePathOf('C:\\data\\ExileWorkbench')).toBe(PATH);
  });
});
