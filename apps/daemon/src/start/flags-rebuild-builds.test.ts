// @layer unit. S35 R12: `--rebuild builds` takes `--game` as `liquidity` does and refuses `--from`.
import { describe, expect, it } from 'vitest';
import { parseRebuildFlags } from './flags.ts';

const DATA_DIR = 'D:\\ew\\data';

const parsed = (argv: readonly string[]) =>
  parseRebuildFlags({
    argv: [...argv, '--data-dir', DATA_DIR],
    localAppData: undefined,
    repoRoot: 'C:\\repo',
    fs: { realPath: (path) => path, identity: () => null },
  });

describe('rebuild builds flags', () => {
  it('builds with game poe1 or poe2 parses to mode builds and that game, absent leaves it out, --from refuses', () => {
    expect(parsed(['--rebuild', 'builds', '--game', 'poe1'])).toEqual({
      ok: true,
      value: { dataDir: DATA_DIR, mode: 'builds', game: 'poe1', from: null },
    });
    expect(parsed(['--rebuild', 'builds', '--game', 'poe2'])).toEqual({
      ok: true,
      value: { dataDir: DATA_DIR, mode: 'builds', game: 'poe2', from: null },
    });
    expect(parsed(['--rebuild', 'builds'])).toStrictEqual({
      ok: true,
      value: { dataDir: DATA_DIR, mode: 'builds', from: null },
    });
    expect(parsed(['--rebuild', 'builds', '--from', '2026-10-30'])).toEqual({
      ok: false,
      error: { reason: 'bad-flag', detail: '--from does not apply to --rebuild builds' },
    });
    expect(parsed(['--rebuild', 'nope'])).toEqual({
      ok: false,
      error: {
        reason: 'bad-flag',
        detail: '--rebuild must be one of verify|repair|liquidity|builds, got "nope"',
      },
    });
  });
});
