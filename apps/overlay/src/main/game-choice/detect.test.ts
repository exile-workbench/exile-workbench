// @layer unit. S24 R19, AC13: detection reads each open window's image name and title (`Path of Exile` for PoE1,
// `Path of Exile 2` for PoE2, a suffix allowed on a known game image); a failed read answers unknown.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { gameTitlesOf, runningOf, windowNotesOf, type OpenWindow } from './detect.ts';

type List = Result<readonly OpenWindow[], string>;

const read = (...windows: readonly (readonly [image: string, title: string])[]): List => ({
  ok: true,
  value: windows.map(([image, title]) => ({ image, title })),
});

const detect = (list: List) => {
  const lines: string[] = [];
  const running = runningOf(list, (line) => lines.push(line));
  return { running, lines };
};

describe('game detection', () => {
  it('PoE1 alone, PoE2 alone, both, no window, a Path of Exile - Notepad title and a failed read answer poe1, poe2, both, neither, neither and unknown, the failure logged', () => {
    const poe1 = ['PathOfExile_x64Steam.exe', 'Path of Exile'] as const;
    const poe2 = ['PathOfExileSteam.exe', 'Path of Exile 2'] as const;
    const cases = [
      [read(poe1), 'poe1'],
      [read(poe2), 'poe2'],
      [read(poe1, poe2), 'both'],
      [read(), 'neither'],
      [read(['notepad.exe', 'Path of Exile - Notepad']), 'neither'],
    ] as const;
    for (const [list, want] of cases) {
      expect(detect(list)).toEqual({ running: want, lines: [] });
    }

    expect(detect({ ok: false, error: 'EnumWindows failed' })).toEqual({
      running: 'unknown',
      lines: [
        'game-choice: the open windows could not be read, running=unknown: EnumWindows failed',
      ],
    });
  });

  it("the client's own title wins over another program's plain one, whichever window is on top", () => {
    const client = ['PathOfExileSteam.exe', 'Path of Exile 2 (1.0.0)'] as const;
    const other = ['notes.exe', 'Path of Exile 2'] as const;

    expect([read(client, other), read(other, client)].map(gameTitlesOf)).toEqual([
      { poe2: 'Path of Exile 2 (1.0.0)' },
      { poe2: 'Path of Exile 2 (1.0.0)' },
    ]);
  });

  it('a window whose image could not be read counts with the exact plain title and not with a suffixed one', () => {
    expect(detect(read(['', 'Path of Exile 2'])).running).toBe('poe2');
    expect(detect(read(['', 'Path of Exile 2 (1.0.0)'])).running).toBe('neither');
  });

  it('a non-game image is never the game, not even with the exact title: Explorer, browsers, Discord, Steam, the Epic launcher', () => {
    const cases = [
      ['explorer.exe', 'Path of Exile 2'],
      ['explorer.exe', 'Path of Exile'],
      ['chrome.exe', 'Path of Exile 2'],
      ['chrome.exe', 'Path of Exile 2 - Trade - Google Chrome'],
      ['msedge.exe', 'Path of Exile 2'],
      ['firefox.exe', 'Path of Exile'],
      ['Discord.exe', 'Path of Exile 2'],
      ['steamwebhelper.exe', 'Path of Exile 2'],
      ['steam.exe', 'Path of Exile 2'],
      ['EpicGamesLauncher.exe', 'Path of Exile 2'],
    ] as const;
    for (const [image, title] of cases) {
      const { running } = detect(read([image, title]));
      expect({ image, title, running }).toEqual({ image, title, running: 'neither' });
    }
  });

  it("the game's image takes its name alone or followed by a non-alphanumeric character, PoE2 before PoE1, and no numbered or run-on name", () => {
    const cases = [
      ['PathOfExileSteam.exe', 'Path of Exile 2', 'poe2'],
      ['PathOfExileSteam.exe', 'Path of Exile 2 (1.0.0)', 'poe2'],
      ['PathOfExileSteam.exe', 'Path of Exile 2 - Conquerors of Wraeclast', 'poe2'],
      ['pathofexile_x64.exe', 'Path of Exile 2', 'poe2'],
      ['PathOfExile_x64Steam.exe', 'Path of Exile', 'poe1'],
      ['PathOfExile_x64Steam.exe', 'Path of Exile (3.28.0)', 'poe1'],
      ['PathOfExile_KG.exe', 'Path of Exile - Mirage', 'poe1'],
      ['PathOfExile_x64_KG.exe', 'Path of Exile', 'poe1'],
      ['PathOfExile.exe', 'Path of Exile', 'poe1'],
      ['PathOfExileSteam.exe', 'Path of Exile 20', 'neither'],
      ['PathOfExileSteam.exe', 'Path of Exile 2x', 'neither'],
      ['PathOfExileSteam.exe', 'Path of Exile 3', 'neither'],
      ['PathOfExileSteam.exe', 'Path of Exiles', 'neither'],
      ['PathOfExileSteam.exe', 'path of exile 2', 'neither'],
      ['PathOfExileSteam.exe', '', 'neither'],
    ] as const;
    for (const [image, title, want] of cases) {
      const { running } = detect(read([image, title]));
      expect({ image, title, running }).toEqual({ image, title, running: want });
    }
  });

  it('a non-game image with a longer, numbered or trailing-space title is no game', () => {
    const titles = ['Path of Exile 20', 'Path of Exile 2x', 'Path of Exile 2 ', 'Path of Exile '];
    for (const title of titles) {
      const { running } = detect(read(['notepad.exe', title]));
      expect({ title, running }).toEqual({ title, running: 'neither' });
    }
  });

  it('fail-open: an unlisted image with the exact plain title counts as the game (today), a suffixed title on it does not', () => {
    const cases = [
      ['PathOfExileEGS.exe', 'Path of Exile 2', 'poe2'],
      ['PathOfExileEGS.exe', 'Path of Exile', 'poe1'],
      ['PathOfExileEGS.exe', 'Path of Exile 2 (1.0.0)', 'neither'],
      ['PathOfExileEGS.exe', 'Path of Exile (3.28.0)', 'neither'],
    ] as const;
    for (const [image, title, want] of cases) {
      const { running } = detect(read([image, title]));
      expect({ image, title, running }).toEqual({ image, title, running: want });
    }
  });

  it('the full title of each game window is answered: the suffixed one as the client shows it, none for a failed read', () => {
    const list = read(
      ['explorer.exe', 'Path of Exile 2'],
      ['PathOfExileSteam.exe', 'Path of Exile 2 (1.0.0)'],
      ['PathOfExile_x64Steam.exe', 'Path of Exile'],
    );

    expect(gameTitlesOf(list)).toEqual({
      poe2: 'Path of Exile 2 (1.0.0)',
      poe1: 'Path of Exile',
    });
    expect(gameTitlesOf({ ok: false, error: 'timed out' })).toEqual({});
  });

  it('W2: an unlisted image with the name and a suffix is noted once per image and title; listed, denied, exact or unrelated rows are not', () => {
    const list = read(
      ['PathOfExileEGS.exe', 'Path of Exile 2 (1.0.0)'],
      ['PathOfExileEGS.exe', 'Path of Exile 2'],
      ['PathOfExileSteam.exe', 'Path of Exile 2 (1.0.0)'],
      ['chrome.exe', 'Path of Exile 2 - Trade - Google Chrome'],
      ['notepad.exe', 'notes'],
    );

    expect(windowNotesOf(list)).toEqual([
      'PathOfExileEGS.exe titled "Path of Exile 2 (1.0.0)" is not a known client image: not attached, set windowTitle',
    ]);
    expect(windowNotesOf({ ok: false, error: 'timed out' })).toEqual([]);
  });

  it('a title holding a question mark or a letter outside ASCII is the title as the client shows it', () => {
    const list = read(
      ['PathOfExileSteam.exe', 'Path of Exile 2 — Ready?'],
      ['PathOfExile_x64Steam.exe', 'Path of Exile (Été)'],
    );

    expect(gameTitlesOf(list)).toEqual({
      poe2: 'Path of Exile 2 — Ready?',
      poe1: 'Path of Exile (Été)',
    });
    expect(windowNotesOf(list)).toEqual([]);
  });
});
