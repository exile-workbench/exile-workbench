// @layer module. S6 R14, AC11: the EE2 core bundle runs init once on its own module-local fetch and document, leaving the process globals alone.
// eslint-disable-next-line no-restricted-imports -- the test serves the generated data folder beside the bundle, which is no fixture
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureEe2CoreBundle } from '../../build/ensure-bundle.ts';
import { createEe2CoreLoader } from './core.ts';

const readerOf =
  (bundleUrl: URL) =>
  (relPath: string): Uint8Array | null =>
    new Uint8Array(readFileSync(fileURLToPath(new URL(relPath, bundleUrl))));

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

describe('ee2 core', () => {
  let bundleUrl = new URL('file:///');

  beforeAll(async () => {
    bundleUrl = await ensureEe2CoreBundle();
  }, 120_000);

  it('after init globalThis.fetch and globalThis.document are the same objects as before and a fetch of https://example.com inside the bundle throws', async () => {
    const fetchBefore: unknown = Reflect.get(globalThis, 'fetch');
    const documentBefore: unknown = Reflect.get(globalThis, 'document');

    const core = await createEe2CoreLoader({ readBytes: readerOf(bundleUrl), bundleUrl })();
    const dataFetch = await bundleFetch(bundleUrl);

    expect(Reflect.get(globalThis, 'fetch')).toBe(fetchBefore);
    expect(Reflect.get(globalThis, 'document')).toBe(documentBefore);
    expect(typeof core.parseClipboard).toBe('function');
    expect(typeof core.createPresets).toBe('function');
    // S13 R39: STAT_BY_REF_V2 is assigned by init, and the loader reads it after: a pseudo feeder ref answers a line.
    expect(core.statByRef('#% to Fire Resistance')).toBeDefined();
    expect(core.statByRef('a ref EE2 does not hold')).toBeUndefined();
    expect(Array.isArray(core.pseudoRules)).toBe(true);
    await expect(dataFetch('https://example.com')).rejects.toThrow(
      /refused fetch of https:\/\/example\.com/,
    );
  });
});
