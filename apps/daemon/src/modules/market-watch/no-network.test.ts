// @layer module. No test of the market-watch module reaches GGG: no test file of its folders imports
// a transport factory or an HTTP client, and the module's trade tests build trade2 over the trade client's fake client or server.
// eslint-disable-next-line no-restricted-imports -- the check reads the market-watch module test files from disk
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const FOLDERS = [
  'apps/daemon/src/modules/market-watch',
  'packages/pricing/src/market-watch',
  'packages/store/src/market-watch',
  'packages/contracts/src/market-watch',
] as const;
const NETWORK = [
  /from ['"]node:https?['"]/u,
  /from ['"]undici['"]/u,
  /\bcreate(?:Own|Ninja)Transport\b/u,
  /from ['"]@exile-workbench\/trade\/[^'"]*http/u,
] as const;

const testFiles = (): readonly string[] =>
  FOLDERS.flatMap((folder) =>
    readdirSync(join(REPO, folder))
      .filter((name) => name.endsWith('.test.ts'))
      .map((name) => `${folder}/${name}`),
  );

describe('market-watch tests', () => {
  it('no test file of the module or the S12b folders imports a transport factory, node:http, node:https or undici, and the module test builds trade2 from the fake client', () => {
    const files = testFiles();
    // Every folder holds tests: an empty list would make the check vacuous.
    expect(FOLDERS.every((folder) => files.some((file) => file.startsWith(folder)))).toBe(true);
    const hits = files.filter((file) => {
      const text = readFileSync(join(REPO, file), 'utf8');
      return NETWORK.some((pattern) => pattern.test(text));
    });
    expect(hits).toEqual([]);

    const tradeTest = readFileSync(join(REPO, FOLDERS[0], 'trade-deps.test.ts'), 'utf8');
    expect(tradeTest).toMatch(/fake/iu);
  });
});
