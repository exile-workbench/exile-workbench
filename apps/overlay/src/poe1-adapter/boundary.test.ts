// @layer module (reads the adapter folder's sources). S24 R13, R14, AC8: the PoE1 adapter imports no game-data, pricing, daemon or routing table (it decides
// nothing about which items price), and its panel mounts for a quest item, asking the daemon, which answers a refusal.
// @vitest-environment happy-dom
// lift-verified 2026-11-29 no-restricted-imports fires without it (node:fs outside apps/overlay/test)
// eslint-disable-next-line no-restricted-imports -- the R14 scan reads this folder's own sources, as packages/price-panel's adapter-boundary test reads poe2-panel's
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Poe1PricePanel from './Poe1PricePanel.vue';

const DIR = import.meta.dirname;
const IMPORT = /(?:\bfrom\s+|\bimport\s+|\bimport\()['"]([^'"]+)['"]/gu;
// R14 and the routing rule (D-S24-2): the daemon decides what prices, never a table in the mount.
const FORBIDDEN = [
  /(?:^|\/)packages\/game-data(?:\/|$)|^@exile-workbench\/game-data/u,
  /(?:^|\/)packages\/pricing(?:\/|$)|^@exile-workbench\/pricing/u,
  /(?:^|\/)apps\/daemon(?:\/|$)|^@exile-workbench\/daemon/u,
  /proxy-routes|routing|route-table/u,
] as const;

const QUEST =
  "Item Class: Quest Items\r\nRarity: Normal\r\nKitava's Heart\r\n--------\r\nQuest Item\r\n";

/** Every forbidden import of the given sources, named `<file>: imports <spec>`. */
const findings = (sources: readonly { path: string; text: string }[]): string[] =>
  sources.flatMap(({ path, text }) =>
    [...text.matchAll(IMPORT)]
      .map(([, spec = '']) => spec)
      .filter((spec) => FORBIDDEN.some((rule) => rule.test(spec)))
      .map((spec) => `${path}: imports ${spec}`),
  );

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PoE1 adapter boundary', () => {
  it('no import of game-data, pricing, the daemon or a routing table, and the panel mounts for a quest item', async () => {
    const sources = readdirSync(DIR)
      .filter((name) => /\.(?:ts|vue)$/u.test(name) && !name.endsWith('.test.ts'))
      .map((name) => ({ path: name, text: readFileSync(join(DIR, name), 'utf8') }));
    expect(sources.map((s) => s.path)).toEqual(
      expect.arrayContaining([
        'adapter.ts',
        'request.ts',
        'item-text.ts',
        'register.ts',
        'Poe1PricePanel.vue',
      ]),
    );
    expect(findings(sources)).toEqual([]);
    expect(
      findings([
        { path: 'a.ts', text: "import { x } from '@exile-workbench/game-data';" },
        { path: 'b.ts', text: "import { y } from '../main/proxy-routes.ts';" },
      ]),
    ).toEqual([
      'a.ts: imports @exile-workbench/game-data',
      'b.ts: imports ../main/proxy-routes.ts',
    ]);

    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: { readonly body?: string }) => {
        if (path === '/ew/price') {
          bodies.push(init.body ?? '');
        }
        return Promise.resolve({
          status: 400,
          text: async () =>
            Promise.resolve(
              JSON.stringify({
                ok: false,
                error: 'a quest item is not traded',
                reason: 'not-tradeable',
              }),
            ),
        });
      }),
    );

    const panel = mount(Poe1PricePanel, {
      props: { item: { rawText: QUEST } },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(bodies.map((body) => parseJsonText(body))).toEqual([
      { ok: true, value: { game: 'poe1', itemText: QUEST, unit: 'chaos' } },
    ]);
    expect(panel.html()).not.toBe('');
    panel.unmount();
  });
});
