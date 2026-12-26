// @layer unit. S15b AC26, R23, R27: the My market screen files and the shared view and loader they paint read the daemon only through the shell's read seam, never a network API of their own.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- reads only: the folder's own sources are the subject, no fixture
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = import.meta.dirname;
const SHARED = join(DIR, '../../../../../../packages/contracts/src/market-watch');
const FORBIDDEN = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;

const sources = (): readonly { readonly name: string; readonly text: string }[] =>
  [DIR, SHARED].flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => /\.(ts|vue)$/.test(name) && !name.endsWith('.test.ts'))
      .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') })),
  );

describe('my market screen files', () => {
  it('no file of the folder holds fetch(, XMLHttpRequest, WebSocket or EventSource, and MyMarketScreen.vue imports hubRead only from @hub/shell/api.ts', () => {
    const files = sources();
    const names = files.map((f) => f.name);
    expect(names).toContain('MyMarketScreen.vue');
    expect(names).toContain('my-market-load.ts');
    const hits = files.flatMap((f) =>
      FORBIDDEN.filter((word) => f.text.includes(word)).map((word) => `${f.name}: ${word}`),
    );
    expect(hits).toEqual([]);

    // D-S15b-X2: the shell is imported relatively; the screen reads through HUB_DEPS, whose read is hubRead.
    const screen = files.find((f) => f.name === 'MyMarketScreen.vue')?.text ?? '';
    const hubReadImports = [...screen.matchAll(/import[^;]*\bhubRead\b[^;]*from '([^']+)'/g)].map(
      (m) => m[1],
    );
    expect(hubReadImports.every((from) => from === '../../shell/api.ts')).toBe(true);
    expect(screen).toContain("import { useHubDeps } from '../../shell/deps.ts';");
    expect(screen).toContain('read: deps.read');
  });
});
