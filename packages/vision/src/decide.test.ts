// @layer unit. The order of the two finders per game, the reason when neither finds anything, and two cards the engine read as one line.
import { describe, expect, it } from 'vitest';
import { decideScreen } from './decide.ts';
import { createNameIndex } from './name-index.ts';
import { screenLines } from './screen-lines.ts';
import { lineAt, poe1Names, rewardRow } from './vision.testkit.ts';

const CARD = [
  lineAt('CURIO DISPLAY', 700, 200),
  lineAt('ORB OF FUSING', 700, 260),
  lineAt('STACK SIZE: 1/20', 700, 310),
] as const;
const LIST = [
  rewardRow('1x Chaos Orb', 2000, 700),
  rewardRow('1x Ancient Orb', 2000, 750),
] as const;

const decide = (game: 'poe1' | 'poe2', lines: Parameters<typeof decideScreen>[1]['lines']) =>
  decideScreen(
    game,
    { lines, panel: [], bands: [], cursor: { x: 700, y: 300 }, height: 1440 },
    createNameIndex(poe1Names()),
  );

describe('decideScreen', () => {
  it('tries the list first in PoE2 and the card first in PoE1, the other one second', () => {
    const both = [...CARD, ...LIST];

    expect([decide('poe2', both).kind, decide('poe1', both).kind]).toEqual(['list', 'item']);
    expect([decide('poe2', CARD).kind, decide('poe1', LIST).kind]).toEqual(['item', 'list']);
  });

  it('asks the second finder only after the first one refused', () => {
    const index = createNameIndex(poe1Names());
    const asked: string[] = [];
    const counted = {
      ...index,
      best: (text: string) => {
        asked.push(text);
        return index.best(text);
      },
    };
    const lines = [...CARD, ...LIST];
    const screen = { lines, panel: [], bands: [], cursor: { x: 700, y: 300 }, height: 1440 };

    expect(decideScreen('poe2', screen, counted).kind).toBe('list');
    expect(asked).toEqual(['Chaos Orb', 'Ancient Orb']);
  });

  it('gives the reason of the finder that saw something, else of the game`s own screen', () => {
    const hidden = CARD.slice(0, 1);

    expect(decide('poe2', hidden)).toMatchObject({ reason: 'name-hidden' });
    expect(decide('poe2', [])).toMatchObject({ reason: 'no-list' });
    expect(decide('poe1', [])).toMatchObject({ reason: 'no-card' });
  });
});

describe('screenLines', () => {
  const word = (text: string, x: number, w: number) => ({ text, x, y: 100, w, h: 20 });

  it('cuts a line where two words stand over 1.6 line heights apart and keeps each part`s own box', () => {
    const words = [word('CURIO', 100, 80), word('DISPLAY', 190, 110), word('CURIO', 333, 80)];

    expect(screenLines([{ x: 100, y: 100, w: 313, h: 20, words }])).toEqual([
      { text: 'CURIO DISPLAY', x: 100, y: 100, w: 200, h: 20 },
      { text: 'CURIO', x: 333, y: 100, w: 80, h: 20 },
    ]);
  });

  it('keeps a gap of exactly 1.6 heights in one line', () => {
    const words = [word('ORB', 100, 50), word('OF', 182, 30)];

    expect(screenLines([{ x: 100, y: 100, w: 112, h: 20, words }]).map((l) => l.text)).toEqual([
      'ORB OF',
    ]);
  });
});
