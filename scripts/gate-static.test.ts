// @layer e2e. gate.mjs --static (S7 R18, AC20) over a planted red tree. Its verdicts, its arguments and its refusal: gate-verdicts.test.ts.
import { describe, expect, it } from 'vitest';
import {
  brokenAt,
  cleanRepo,
  dropRepo,
  git,
  legLine,
  plants,
  put,
  readBack,
  runGate,
  writeRepo,
} from '../packages/config/testing/gate-fixture.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';
import { GREEN_RECORD } from './gate.mjs';

describe('gate --static', () => {
  // Only the real tools show that each one's own finding ends as a FAIL of its leg that names the file, beside the others.
  it(
    'a red tree: the seven checks alone, a lint error, a path import past an index.ts and a type error below a vendor lookalike each by name, and the full-green record as it was',
    { timeout: loadScaledMs(60_000) },
    async () => {
      const pastIndex = plants()['pastIndex'] ?? {};
      const at = 'apps/daemon/src/modules/a/index.ts';
      const root = writeRepo({
        ...cleanRepo(),
        ...pastIndex,
        [at]: `${pastIndex[at] ?? ''}debugger;\n`,
        ...brokenAt('packages/overlay/src/vendor'),
      });
      try {
        await git(root, ['init', '-q']);
        put(root, `.git/${GREEN_RECORD}`, 'older\n');

        const { code, out } = await runGate(['--static', '--root', root], root);
        const legs = out
          .split('\n')
          .filter((l) => /^[A-Z-]+ [a-z-]+ \d+$/u.test(l))
          .map((l) => l.split(' ')[1]);

        expect(out.trimEnd().split('\n').at(-1), out).toBe('static: FAIL');
        expect(code).toBe(1);
        expect(legs).toEqual([
          'tsc',
          'vue-tsc',
          'eslint',
          'prettier',
          'depcruise',
          'knip',
          'duplication-scan',
        ]);
        expect(legLine(out, 'eslint')).toMatch(/^FAIL/u);
        expect(out).toMatch(/apps[\\/]daemon[\\/]src[\\/]modules[\\/]a[\\/]index\.ts/u);
        expect(out).toContain('no-debugger');
        expect(legLine(out, 'depcruise')).toMatch(/^FAIL/u);
        expect(out).toContain(
          'error module-only-through-index: apps/daemon/src/modules/a/index.ts → apps/daemon/src/modules/b/inner.ts',
        );
        expect(legLine(out, 'tsc')).toMatch(/^FAIL/u);
        expect(out).toMatch(/src[\\/]vendor[\\/]bad\.ts/u);
        expect(out).not.toContain('gate:');
        expect(readBack(root, `.git/${GREEN_RECORD}`)).toBe('older\n');
      } finally {
        dropRepo(root);
      }
    },
  );
});
