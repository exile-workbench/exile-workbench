// @layer e2e. S32 R16, Task 13 (docs/standard/tooling.md relaxations): only the extension's two composition roots may use globalThis.fetch, Date.now and a call at module load; the same code planted in any other extension file is refused.
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './cruise.ts';

// What a composition root does: hands the page's fetch and the clock on, and starts at load.
const ROOT_CODE = [
  'const wire = (): { fetch: typeof fetch; now: number } => ({',
  '  fetch: globalThis.fetch,',
  '  now: Date.now(),',
  '});',
  'wire();',
  '',
].join('\n');

const GUARDED = ['no-restricted-properties', 'no-restricted-syntax'] as const;

// The guarded findings for ROOT_CODE linted as the existing `file` (its text on disk is not read): rule id and the
// first words of its message. A fatal parse (no rule id) is kept, so a file the typed parser cannot see fails loudly.
const findings = async (file: string): Promise<readonly string[]> => {
  const [result] = await new ESLint({ cwd: repoRoot() }).lintText(ROOT_CODE, {
    filePath: join(repoRoot(), file),
  });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === null || GUARDED.some((id) => id === m.ruleId))
    .map((m) => `${m.ruleId ?? 'fatal'}: ${m.message.split('. ')[0] ?? ''}`);
};

describe('fitness: the extension composition roots', () => {
  it('the popup entry and the worker entry may use globalThis.fetch, Date.now and a start at load', async () => {
    expect(await findings('apps/browser-ext/src/entrypoints/popup/main.ts')).toEqual([]);
    expect(await findings('apps/browser-ext/src/entrypoints/background.ts')).toEqual([]);
  }, 60_000);

  it('the same code planted in another extension file is refused for each of the three', async () => {
    const refused = [
      "no-restricted-properties: 'globalThis.fetch' is restricted from being used",
      "no-restricted-properties: 'Date.now' is restricted from being used",
      'no-restricted-syntax: Work at module load runs on import and once per process',
    ];

    expect(await findings('apps/browser-ext/src/worker/state.ts')).toEqual(refused);
    expect(await findings('apps/browser-ext/src/entrypoints/popup/popup-view.ts')).toEqual(refused);
  }, 60_000);
});
