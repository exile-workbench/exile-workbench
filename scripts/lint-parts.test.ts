// @layer unit. ADR-0008: the parts of the whole tree's ESLint cover it once, and together they say what one run would.
import { describe, expect, it } from 'vitest';
import type { Run } from './gate.mjs';
import { lintParts, lintRunOf } from './lint-parts.mjs';

const ran = (code: number | null, stdout = '', error?: string): Run => ({
  ...{ code, signal: null, error, stdout, stderr: '' },
});

describe('the parts of the whole lint', () => {
  it('the last part is the root without every folder another part names', () => {
    const parts = lintParts('root', () => true);
    const named = parts.slice(0, -1).flat();

    expect(named.length).toBeGreaterThan(3);
    expect(new Set(named).size).toBe(named.length);
    expect(parts.at(-1)).toEqual([
      '.',
      ...named.flatMap((dir) => ['--ignore-pattern', `${dir}/**`]),
    ]);
  });

  it('a folder that is not there is no part, and a repo with none of them is one run over the root', () => {
    const onlyPob = lintParts('root', (path) =>
      path.replaceAll('\\', '/').endsWith('packages/pob/src'),
    );

    expect(onlyPob).toEqual([
      ['packages/pob/src'],
      ['.', '--ignore-pattern', 'packages/pob/src/**'],
    ]);
    expect(lintParts('root', () => false)).toEqual([['.']]);
  });
});

describe('the parts as one run', () => {
  const by = { isLost: (r: Run) => r.code !== 0 && r.code !== 1, tail: 4 };

  it('all clean is clean, and a long part hides the findings of no other', () => {
    expect(lintRunOf([ran(0, 'a'), ran(0)], by)).toMatchObject({ code: 0, stdout: '' });
    const long = ran(1, 'l1\nl2\nl3\nl4\nl5\n');
    expect(lintRunOf([ran(1, 'one'), ran(0, 'quiet'), long], by)).toMatchObject({
      code: 1,
      stdout: 'one\nl4\nl5',
    });
  });

  it.each([ran(2, 'a crash'), ran(null, '', 'timed out after 600000 ms'), ran(134)])(
    'a part that did not run is the answer, whatever the others found: %o',
    (lost) => {
      expect(lintRunOf([ran(1, 'one'), lost, ran(0)], by)).toBe(lost);
    },
  );
});
