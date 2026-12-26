// @layer unit. S15b AC28, R25: Sales mounted with game poe1 reads its game's ledger (S31 R2), and with poe2 paints its ledger from recorded answers, over a HUB_DEPS fake.
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the contracts' recorded answers, as the shell's tests read them
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { fakeDaemon, ok, statusOf } from '../../hub-daemon.testing.ts';
import type { HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import SalesScreen from './SalesScreen.vue';

const REPO = join(import.meta.dirname, '../../../../../../');

const fixture = (repoPath: string): unknown => {
  const read = parseJsonText(readFileSync(join(REPO, repoPath), 'utf8'));
  if (!read.ok) {
    throw new Error(`${repoPath} is not JSON: ${read.error}`);
  }
  return read.value;
};

// The contracts' status fixture with the PoE2 league set and sales-watch off.
const statusBody = (league: string): unknown => {
  const parsed = fixture('packages/contracts/fixtures/status/m1.json');
  const status =
    typeof parsed === 'object' && parsed !== null && 'status' in parsed ? parsed.status : {};
  const base = typeof status === 'object' && status !== null ? status : {};
  const config = 'config' in base && typeof base.config === 'object' ? base.config : {};
  return { ...base, config: { ...config, poe2League: league }, workers: [] };
};

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

// Deps that record every read and fetch and answer down.
const recordingDeps = (): HubDeps & { calls: string[] } => {
  const calls: string[] = [];
  return {
    read: async <T>(path: string): Promise<HubRead<T>> => {
      calls.push(`read ${path}`);
      return Promise.resolve({ kind: 'down', cause: 'no daemon in this test' });
    },
    fetch: async (path) => {
      calls.push(`fetch ${path}`);
      return Promise.reject(new Error('no daemon in this test'));
    },
    on: (kind) => {
      calls.push(`on ${kind}`);
      return () => undefined;
    },
    onResync: () => () => undefined,
    calls,
  };
};

describe('sales screen', () => {
  it('mounted with game poe1 over a HUB_DEPS fake it reads status then the PoE1 ledger', async () => {
    const sales = fixture('packages/contracts/fixtures/sell/sales.json');
    const { deps, paths } = fakeDaemon((path) =>
      ok(path === '/status' ? statusOf({ poe1League: 'Mercenaries' }) : sales),
    );
    const wrapper = mount(SalesScreen, {
      props: { game: 'poe1', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(paths).toEqual(['/status', '/sales?game=poe1&league=Mercenaries&limit=500']);
    wrapper.unmount();
  });

  it('mounted with game poe2 over recorded answers it reads status then one sales page, paints both ledger rows, the off line and the sale left out of the total', async () => {
    // The fixture's sales are on 01.11.2026: the clock sits a day later, inside the 30 d window.
    vi.setSystemTime(1_793_520_000_000);
    const paths: string[] = [];
    const bodies: Readonly<Record<string, unknown>> = {
      '/status': statusBody('Rise of the Abyssal'),
      '/sales': fixture('packages/contracts/fixtures/sell/sales.json'),
    };
    const deps: HubDeps = {
      ...recordingDeps(),
      read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
        paths.push(path);
        const parsed = schema.safeParse(bodies[path.split('?')[0] ?? '']);
        return Promise.resolve(
          parsed.success
            ? { kind: 'ok', status: 200, value: parsed.data }
            : { kind: 'unparsed', detail: parsed.error.message },
        );
      },
    };
    const wrapper = mount(SalesScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
      attachTo: document.body,
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(paths.map((p) => p.split('?')[0])).toEqual(['/status', '/sales']);
    const text = wrapper.text();
    expect(text).toContain('Grim Bite');
    expect(text).toContain('Sapphire Ring');
    expect(text).toContain('Sales watch is off, so new sales are not read.');
    expect(text).toContain('1 not in the total: no exchange rate was stored');
    expect(text).toContain('listed');
    expect(text).toContain('ledger');
    wrapper.unmount();
  });

  it('B-W4: the unpriced row sold 25 h ago is named as left out of the total in the 7 d and 30 d cells, none in 24 h and none in the head', async () => {
    vi.setSystemTime(1_793_520_000_000);
    const bodies: Readonly<Record<string, unknown>> = {
      '/status': statusBody('Rise of the Abyssal'),
      '/sales': fixture('packages/contracts/fixtures/sell/sales.json'),
    };
    const deps: HubDeps = {
      ...recordingDeps(),
      read: async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
        const parsed = schema.safeParse(bodies[path.split('?')[0] ?? '']);
        return Promise.resolve(
          parsed.success
            ? { kind: 'ok', status: 200, value: parsed.data }
            : { kind: 'unparsed', detail: parsed.error.message },
        );
      },
    };
    const wrapper = mount(SalesScreen, {
      props: { game: 'poe2', query: {} },
      global: { provide: { [HUB_DEPS]: deps } },
      attachTo: document.body,
    });
    await vi.advanceTimersByTimeAsync(0);

    const cellText = (label: string): string =>
      wrapper.get(`[role="group"][aria-label="${label}"]`).text();
    expect(cellText('24 h')).not.toContain('not in the total');
    expect(cellText('7 d')).toContain('1 not in the total');
    expect(cellText('30 d')).toContain('1 not in the total');
    expect(wrapper.text().match(/1 not in the total/g)).toHaveLength(2);
    wrapper.unmount();
  });
});
