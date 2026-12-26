// @layer unit. S26 R8, S30 R5: the rebuild command line's --game, which every mode takes for either game.
import { describe, expect, it } from 'vitest';
import { parseRebuildFlags } from './flags.ts';

const DATA_DIR = 'D:\\ew\\data';
const REPO_ROOT = 'C:\\repo';

/** The command line parsed over path reads that only record the paths they are asked for. */
const parsed = (argv: readonly string[]) => {
  const read: string[] = [];
  const flags = parseRebuildFlags({
    argv: [...argv, '--data-dir', DATA_DIR],
    localAppData: undefined,
    repoRoot: REPO_ROOT,
    fs: {
      realPath: (path) => {
        read.push(path);
        return path;
      },
      identity: () => null,
    },
  });
  return { flags, read };
};

const badFlag = (detail: string) => ({ ok: false, error: { reason: 'bad-flag', detail } });

describe('rebuild --game', () => {
  it('liquidity with game poe1 parses to mode liquidity and game poe1', () => {
    const poe1 = parsed(['--rebuild', 'liquidity', '--game', 'poe1']);
    expect(poe1.flags).toEqual({
      ok: true,
      value: { dataDir: DATA_DIR, mode: 'liquidity', game: 'poe1', from: null },
    });
    expect(poe1.read).toContain(DATA_DIR);

    const poe2 = parsed(['--rebuild', 'liquidity', '--game', 'poe2']);
    expect(poe2.flags).toEqual({
      ok: true,
      value: { dataDir: DATA_DIR, mode: 'liquidity', game: 'poe2', from: null },
    });
    expect(poe2.read).toContain(DATA_DIR);
  });

  it('verify and repair take game poe1 and poe2, absent leaves the member out, and game poe3 refuses naming poe1 and poe2', () => {
    for (const mode of ['verify', 'repair'] as const) {
      for (const game of ['poe1', 'poe2'] as const) {
        expect(parsed(['--rebuild', mode, '--game', game, '--from', '2026-10-30']).flags).toEqual({
          ok: true,
          value: { dataDir: DATA_DIR, mode, game, from: '2026-10-30' },
        });
      }
      // No game member: runRebuild reads its absence as poe2, as S9's command lines did.
      const absent = parsed(['--rebuild', mode]).flags;
      expect(absent).toStrictEqual({ ok: true, value: { dataDir: DATA_DIR, mode, from: null } });
      for (const game of ['poe3', 'POE1', '']) {
        expect(parsed(['--rebuild', mode, '--game', game]).flags).toEqual(
          badFlag(`--game must be one of poe1|poe2, got "${game}"`),
        );
      }
    }
  });
});
