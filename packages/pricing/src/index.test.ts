// @layer unit. The package's source imports no fs, store or trade.
import { describe, expect, it } from 'vitest';

// Vite's static glob: the source text arrives as module imports, so the test needs no fs import (repo lint).
declare global {
  // lift-verified 2026-10-28 consistent-type-definitions fires without it
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- ImportMeta merges only through an interface
  interface ImportMeta {
    glob: (
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ) => Record<string, string>;
  }
}

const FORBIDDEN =
  /from\s+['"](node:fs(\/promises)?|fs(\/promises)?|@exile-workbench\/(store|trade)(\/[^'"]*)?)['"]/;

// Every source file of the package except tests and test support, by path relative to src/.
const packageSources = (): Record<string, string> =>
  import.meta.glob(['./**/*.ts', '!./**/*.test.ts', '!./testing/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });

describe('package imports', () => {
  it('imports none of fs, store or trade anywhere in the package source outside tests', () => {
    const sources = Object.entries(packageSources());
    const offenders = sources.filter(([, text]) => FORBIDDEN.test(text)).map(([path]) => path);

    expect(sources.length).toBeGreaterThan(50);
    expect(sources.map(([path]) => path)).toContain('./index.ts');
    expect(offenders).toEqual([]);
  });
});
