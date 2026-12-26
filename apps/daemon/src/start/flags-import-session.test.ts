// @layer unit. S27 R19, AC10: the import-session command line, its data folder rules and its refusals, which never quote an argument.
import { describe, expect, it } from 'vitest';
import { parseImportSessionFlags, type FlagsInput } from './flags.ts';

const input = (...argv: readonly string[]): FlagsInput => ({
  argv,
  localAppData: 'C:\\Users\\t\\AppData\\Local',
  repoRoot: 'C:\\repo',
  fs: { identity: () => null, realPath: (path) => path },
});

describe('import-session flags', () => {
  it('a file and replace parse with the data folder rules, a missing file value refuses bad-flag', () => {
    const file = 'C:\\ew-test\\cookie.txt';
    expect(parseImportSessionFlags(input('--import-session', file))).toEqual({
      ok: true,
      value: { file, replace: false, dataDir: 'C:\\Users\\t\\AppData\\Local\\ExileWorkbench' },
    });
    expect(
      parseImportSessionFlags(
        input('--import-session', file, '--replace', '--data-dir', 'C:\\ew-data'),
      ),
    ).toEqual({ ok: true, value: { file, replace: true, dataDir: 'C:\\ew-data' } });

    const refused: readonly (readonly string[])[] = [
      ['--import-session'],
      ['--import-session', ''],
      ['--import-session', '--replace'],
      ['--replace'],
      ['--import-session', file, '--data-dir', 'relative'],
      ['--import-session', file, '--data-dir', 'C:\\repo\\data'],
      ['--import-session', file, '--port', '1'],
    ];
    for (const argv of refused) {
      const parsed = parseImportSessionFlags(input(...argv));
      expect(parsed.ok ? null : parsed.error.reason, argv.join(' ')).toBe('bad-flag');
    }
  });

  it('a stray argument, which may be the cookie itself, is refused unquoted', () => {
    const parsed = parseImportSessionFlags(input('--import-session', 'f', 'own0session0value'));
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain('own0session0value');
  });
});
