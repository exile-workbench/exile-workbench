// @layer module. S23 AC4 (R4, R6): the APT core bundle answers a fetch of its English data through its own data door,
// refuses any other URL, leaves globalThis.fetch alone, and one loader runs init once for two loads.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureAptCoreBundle } from '../../build/ensure-apt-bundle.ts';
import { createAptCoreLoader } from './core.ts';
import { aptDataReader } from './data-fetch.ts';

const readFile = (path: string): Uint8Array | null =>
  existsSync(path) ? new Uint8Array(readFileSync(path)) : null;

/** The bundle's own fetch, exported for this test: the same module instance the loader initialised. */
const bundleFetch = async (bundleUrl: URL): Promise<(input: string) => Promise<unknown>> => {
  // eslint-disable-next-line no-restricted-syntax -- the generated bundle, loaded by its injected URL as core.ts does
  const mod: unknown = await import(bundleUrl.href);
  const dataFetch: unknown =
    typeof mod === 'object' && mod !== null ? Reflect.get(mod, 'dataFetch') : null;
  if (typeof dataFetch !== 'function') {
    throw new Error('the bundle exports no dataFetch');
  }
  return async (input) => {
    const answer: unknown = await Reflect.apply(dataFetch, undefined, [input]);
    return answer;
  };
};

describe('APT core', () => {
  let bundleUrl = new URL('file:///');
  const reads: string[] = [];
  const fetchBefore: unknown = Reflect.get(globalThis, 'fetch');
  let load: ReturnType<typeof createAptCoreLoader> = async () =>
    Promise.reject(new Error('not built'));

  beforeAll(async () => {
    bundleUrl = await ensureAptCoreBundle();
    const read = aptDataReader(bundleUrl, readFile);
    load = createAptCoreLoader({
      bundleUrl,
      readBytes: (relPath) => {
        reads.push(relPath);
        return read(relPath);
      },
    });
    // Spec budget: init under 2000 ms on the dev machine, read off vitest's own timings, never asserted.
    await load();
  }, 120_000);

  it('a bundle fetch of a public/data/en file answers it', async () => {
    const dataFetch = await bundleFetch(bundleUrl);
    const answer = await dataFetch(new URL('data/en/app_i18n.json', bundleUrl).href);
    expect(answer instanceof Response ? answer.status : null).toBe(200);
  });

  it('any other URL is refused', async () => {
    const dataFetch = await bundleFetch(bundleUrl);
    await expect(dataFetch('https://example.com/data/en/items.ndjson')).rejects.toThrow(
      /refused fetch of https:\/\/example\.com/,
    );
  });

  it('globalThis.fetch is the same object before and after init', () => {
    expect(Reflect.get(globalThis, 'fetch')).toBe(fetchBefore);
  });

  it('init runs once for two loads', async () => {
    const [first, second] = await Promise.all([load(), load()]);
    expect(second).toBe(first);
    expect(reads.filter((path) => path === 'data/en/items.ndjson')).toHaveLength(1);
    expect(typeof first.parseClipboard).toBe('function');
  });

  it('the data door reads under data/ only', () => {
    const read = aptDataReader(bundleUrl, readFile);
    expect([read('../apt-core.key'), read('data/../apt-core.key')]).toEqual([null, null]);
  });
});
