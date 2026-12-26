// @layer module. S13 R3, AC3: the store names no pricing dependency and no store file imports it.
// eslint-disable-next-line no-restricted-imports -- the contract reads the package manifest and its source files
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PRICING = ['@exile-workbench', 'pricing'].join('/');
const SELF = 'no-pricing.contract.test.ts';

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return filesUnder(path);
    }
    return /\.(?:ts|mts|js|mjs)$/.test(entry.name) && entry.name !== SELF ? [path] : [];
  });

describe('store has no pricing', () => {
  it('packages/store/package.json names no @exile-workbench/pricing and no file under packages/store/src or packages/store/testing imports it', () => {
    const manifest = readFileSync(join(ROOT, 'package.json'), 'utf8');
    const files = [...filesUnder(join(ROOT, 'src')), ...filesUnder(join(ROOT, 'testing'))];

    expect(manifest.includes(PRICING)).toBe(false);
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((file) => readFileSync(file, 'utf8').includes(PRICING))).toEqual([]);
  });
});
