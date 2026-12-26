// @layer unit. S30 R7, R8: the worker takes --game poe1, refuses any other game by name, and each game's run reads and writes its own folders, PoE2's as S18 wrote them.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseArgs, pathsOf } from './args.ts';

const argv = (game: string): readonly string[] => [
  '--data-dir',
  'B:\\data',
  '--game',
  game,
  '--league',
  'Mercenaries',
  '--rules',
  'B:\\rules',
];

describe('parseArgs per game', () => {
  it('--game poe1 and poe2 parse, and poe3 refuses naming the game', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      expect(parseArgs(argv(game))).toEqual({
        ok: true,
        value: { dataDir: 'B:\\data', game, league: 'Mercenaries', rules: 'B:\\rules' },
      });
    }
    expect(parseArgs(argv('poe3'))).toEqual({
      ok: false,
      error: '--game poe3: only poe1 and poe2 are graded',
    });
  });
});

describe('pathsOf', () => {
  it('poe2 keeps its state file, archive, grading/tmp and grading/poe2, and poe1 has its own four', () => {
    expect(pathsOf({ dataDir: 'data', game: 'poe2' })).toEqual({
      state: join('data', 'state-poe2.db'),
      archive: join('data', 'archive', 'poe2'),
      tmp: join('data', 'grading', 'tmp'),
      reports: join('data', 'grading', 'poe2'),
    });
    expect(pathsOf({ dataDir: 'data', game: 'poe1' })).toEqual({
      state: join('data', 'state-poe1.db'),
      archive: join('data', 'archive', 'poe1'),
      tmp: join('data', 'grading', 'poe1', 'tmp'),
      reports: join('data', 'grading', 'poe1'),
    });
  });
});
