// @layer budget (one patched APT tree and one esbuild bundle of its Prices: over the module cap by the tree copy).
// S24 R30: a price download the newer one supersedes ends silently, any other failure is warned once and keeps the prices.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createClock } from '../../src/adapters/clock.ts';
import { bundleFrom } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';

const PATCHES = ['0001-mount-ew-main.patch', '0002-proxy-to-daemon.patch'] as const;

// The host the prices are asked from and the selected league both live in the test.
const IPC_STUB = [
  'const g = globalThis as unknown as { ewProxy: (url: string, init: { signal: AbortSignal }) => Promise<Response> }',
  'export const Host = { proxy: (url: string, init: { signal: AbortSignal }) => g.ewProxy(url, init) }',
  '',
].join('\n');
const LEAGUES_STUB = [
  "import { computed, shallowRef } from 'vue'",
  "const selectedId = shallowRef('Standard')",
  "const selected = computed(() => ({ id: selectedId.value, isPopular: true, realm: 'pc-ggg' }))",
  'export const useLeagues = () => ({ selectedId, selected })',
  '',
].join('\n');
const ENTRY = [
  "export { usePoeninja } from '@/web/background/Prices'",
  "export { useLeagues } from './ew-leagues-stub'",
  '',
].join('\n');

const BLOB = '{"type":"Currency","lines":[{"name":"Divine Orb","chaos":150,"graph":[]}]}';

const functionSchema = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === 'function');
// z.custom hands back the ref itself: z.object would copy it, and the copy would neither update nor be watched.
const refSchema = z.custom<{ value: unknown }>(
  (v) => typeof v === 'object' && v !== null && 'value' in v,
);
const PricesSchema = z.object({
  xchgRate: refSchema,
  queuePricesFetch: functionSchema,
  initialLoading: functionSchema,
});
const LeaguesSchema = z.object({ selectedId: refSchema });

type Download = {
  readonly answer: (response: Response) => void;
  readonly fail: (error: Error) => void;
};

// Node reports an unhandled rejection after the microtask queue drains.
const settle = async (): Promise<void> => createClock().wait(0);
const HOUR_MS = 60 * 60 * 1000;

describe('PoE1 price download', () => {
  // The faked clock only moves forward, past the 31 minutes a download stays fresh.
  let now = Date.parse('2026-12-23T12:00:00Z');
  let tree = '';
  let prices: z.infer<typeof PricesSchema>;
  let leagues: z.infer<typeof LeaguesSchema>;
  const downloads: Download[] = [];
  const unhandled: unknown[] = [];
  const keep = (reason: unknown): void => {
    unhandled.push(reason);
  };

  beforeAll(async () => {
    tree = await applyPatches('apt', PATCHES);
    const src = join(tree, 'renderer/src');
    writeFileSync(join(src, 'ew-ipc-stub.ts'), IPC_STUB);
    writeFileSync(join(src, 'web/background/ew-leagues-stub.ts'), LEAGUES_STUB);
    writeFileSync(join(src, 'web/background/ew-prices-entry.ts'), ENTRY);
    // As window.fetch does: an abort rejects the pending request with the signal's AbortError.
    Reflect.set(
      globalThis,
      'ewProxy',
      async (_url: string, { signal }: { signal: AbortSignal }) => {
        const { promise, resolve, reject } = Promise.withResolvers<Response>();
        signal.addEventListener('abort', () => {
          reject(new DOMException('This operation was aborted', 'AbortError'));
        });
        downloads.push({ answer: resolve, fail: reject });
        return promise;
      },
    );
    const mod = await bundleFrom(tree, 'renderer/src/web/background/ew-prices-entry.ts', {
      '@/web/background/IPC': join(src, 'ew-ipc-stub.ts'),
      './Leagues': join(src, 'web/background/ew-leagues-stub.ts'),
    });
    // The module polls on an interval, which must not outlive the file.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(now);
    prices = PricesSchema.parse(functionSchema.parse(mod['usePoeninja'])());
    leagues = LeaguesSchema.parse(functionSchema.parse(mod['useLeagues'])());
    process.on('unhandledRejection', keep);
  }, loadScaledMs(180_000));

  afterEach(() => {
    vi.restoreAllMocks();
    downloads.length = 0;
    unhandled.length = 0;
  });

  afterAll(() => {
    process.off('unhandledRejection', keep);
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, 'ewProxy');
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  const switchLeague = async (id: string): Promise<void> => {
    leagues.selectedId.value = id;
    await settle();
  };

  it('a superseded download ends silently and leaves loading on for the newer one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await switchLeague('Mercenaries');
    await switchLeague('Hardcore Mercenaries');

    expect(downloads).toHaveLength(2);
    expect(unhandled).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(prices.initialLoading()).toBe(true);

    downloads[1]?.answer(new Response(BLOB));
    await settle();

    expect(prices.xchgRate.value).toBe(150);
    expect(prices.initialLoading()).toBe(false);
  });

  it.each([
    [
      'a refused connection',
      (d: Download) => {
        d.fail(new TypeError('Failed to fetch'));
      },
    ],
    [
      'an error status',
      (d: Download) => {
        d.answer(new Response('{"error":{}}', { status: 502 }));
      },
    ],
  ])('%s is warned once and the last prices stay', async (name, breakIt) => {
    await switchLeague(name);
    downloads[0]?.answer(new Response(BLOB));
    await settle();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    now += HOUR_MS;
    vi.setSystemTime(now);

    prices.queuePricesFetch();
    const failed = downloads[1];
    if (failed !== undefined) {
      breakIt(failed);
    }
    await settle();

    expect(downloads).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(unhandled).toEqual([]);
    expect(prices.xchgRate.value).toBe(150);
  });
});
