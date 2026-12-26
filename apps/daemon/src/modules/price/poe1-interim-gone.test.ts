// @layer module. S23 R36, AC30: S25 R14's interim PoE1 refusal is gone: no source under apps or packages holds its text.
// lift-verified 2026-11-29 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- the scan reads the repo's own source files
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
// Built from parts, so this file does not hold the text it scans for.
const INTERIM = ['PoE1 pricing', 'comes with S23'].join(' ');
const SKIPPED = ['node_modules', 'dist', 'generated', 'coverage', '.vite'] as const;
// The test's own name quotes the text (the plan's AC30 name).
const SELF = 'poe1-interim-gone.test.ts';

/** Every TS, Vue and JS source under `dir`, build output and installed packages left out. */
const sourcesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED.some((name) => name === entry.name) ? [] : sourcesUnder(path);
    }
    return /\.(?:ts|mts|vue|js|mjs)$/.test(entry.name) && entry.name !== SELF ? [path] : [];
  });

describe('S25 interim gone', () => {
  it('no source under apps or packages holds PoE1 pricing comes with S23', () => {
    const files = [...sourcesUnder(join(REPO, 'apps')), ...sourcesUnder(join(REPO, 'packages'))];

    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((file) => readFileSync(file, 'utf8').includes(INTERIM))).toEqual([]);
  });
});
