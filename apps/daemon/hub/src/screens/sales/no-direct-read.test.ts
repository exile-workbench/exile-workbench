// @layer unit. S15b AC26, R23: the Sales screen files read the daemon only through the shell's read seam, never a network API of their own.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- reads only: the folder's own sources are the subject, no fixture
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = import.meta.dirname;
const FORBIDDEN = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const;

const sources = (): readonly { readonly name: string; readonly text: string }[] =>
  readdirSync(DIR)
    .filter((name) => /\.(ts|vue)$/.test(name) && !name.endsWith('.test.ts'))
    .map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }));

describe('sales screen files', () => {
  it('no file of the folder holds fetch(, XMLHttpRequest, WebSocket or EventSource, and SalesScreen.vue imports hubRead only from @hub/shell/api.ts', () => {
    const files = sources();
    expect(files.map((f) => f.name)).toContain('SalesScreen.vue');
    const hits = files.flatMap((f) =>
      FORBIDDEN.filter((word) => f.text.includes(word)).map((word) => `${f.name}: ${word}`),
    );
    expect(hits).toEqual([]);

    // D-S15b-X2: the shell is imported relatively; the screen reads through HUB_DEPS, whose read is hubRead.
    const screen = files.find((f) => f.name === 'SalesScreen.vue')?.text ?? '';
    const hubReadImports = [...screen.matchAll(/import[^;]*\bhubRead\b[^;]*from '([^']+)'/g)].map(
      (m) => m[1],
    );
    expect(hubReadImports.every((from) => from === '../../shell/api.ts')).toBe(true);
    expect(screen).toContain("import { useHubDeps } from '../../shell/deps.ts';");
    expect(screen).toContain('read: deps.read');
  });
});
