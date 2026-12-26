// @layer module. S29 R2, AC2: the queries a tick re-fetches and the listings it asks of each, over a real store.
import { QueryIdSchema } from '@exile-workbench/contracts';
import { createJob, type InProcessSpec } from '@exile-workbench/workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { scannerModule } from './index.ts';
import { HOUR, idOf, scannerRig, WORLD } from './scanner-rig.testing.ts';

const NOW = WORLD.now;
const MINUTE = 60_000;

const unused = (): never => {
  throw new Error('not used');
};
/** A client nothing is sent through: an empty store picks nothing. */
const client = {
  search: unused,
  fetch: unused,
  exchange: unused,
  leagues: unused,
  tradeData: unused,
  status: unused,
  sessionSaved: unused,
  ownShopSearch: unused,
  history: unused,
  account: unused,
  stashTabs: unused,
} as const;

describe('scanner pick', () => {
  const opened: ReturnType<typeof scannerRig>[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.splice(0).map(async (r) => r.close()));
  });

  it("an own account's listings are never asked and so never vanish, and a tick of own listings only sends nothing", async () => {
    const r = scannerRig();
    opened.push(r);
    await r.plant({ q: 'h1', ts: NOW - HOUR, ids: [2] });
    r.gone.add(idOf(2));
    // The rig plants each listing as Seller1#0001's.
    expect(await r.tick({ ownAccounts: () => ['SELLER1#0001'] })).toBe('unchanged');
    expect([r.sent(), r.vanishes()]).toEqual([[], []]);
    expect(await r.tick({ ownAccounts: () => ['Other#0001'] })).toBe('changed');
    expect(r.vanishes().map((v) => v.listingId)).toEqual([idOf(2)]);
  });

  it("the module's job picks with the trade section's own accounts", async () => {
    const r = scannerRig();
    opened.push(r);
    const pick = vi.spyOn(r.test.store.scanner, 'pick');
    const specs: InProcessSpec[] = [];
    const ctx = testModuleContext('scanner', {
      storeFor: () => ({ ok: true, value: r.test.store }),
      leagueOf: () => WORLD.league,
      ownAccounts: () => ['Seller1#0001'],
      peers: { ...basePeers(), tradeFor: () => client },
      jobs: {
        define: (spec) => {
          if (spec.kind === 'child') {
            throw new Error('the scanner defines no child job');
          }
          specs.push(spec);
          const clock = { now: () => 0, setTimer: () => () => undefined };
          return {
            ...createJob(spec, { clock, wallMs: () => 0, rng: () => 0.5 }),
            stop: async () => Promise.resolve(),
          };
        },
        state: { get: unused, put: unused },
      },
    });
    const started = await scannerModule.start(ctx, { poe1Enabled: true });
    expect(await specs[0]?.tick(new AbortController().signal)).toBe('unchanged');
    expect(pick.mock.calls.map(([o]) => o.ownAccounts)).toEqual([['Seller1#0001']]);
    await started.stop?.();
  });

  it('with query ids first seen 20 min, 1 h, 3 h, 47 h and 49 h ago, a shop-watch-poe1 first row, a scanner-poe1 first row, later scanner-poe1 rows on the 47 h id and a scan_runs row of the 3 h id, the tick picks the 47 h and 1 h ids before the 3 h id and never the others, at most 10 listing ids each by lowest result_index', async () => {
    const r = scannerRig();
    opened.push(r);
    const wide = Array.from({ length: 14 }, (_, i) => 100 - i);
    await r.plant({ q: 'm20', ts: NOW - 20 * MINUTE, ids: [1] });
    await r.plant({ q: 'h1', ts: NOW - HOUR, ids: [2] });
    await r.plant({ q: 'h3', ts: NOW - 3 * HOUR, ids: [3] });
    await r.plant({ q: 'h47', ts: NOW - 47 * HOUR, ids: wide });
    await r.plant({ q: 'h47', ts: NOW - 2 * HOUR, ids: wide, origin: 'scanner-poe1' });
    await r.plant({ q: 'h49', ts: NOW - 49 * HOUR, ids: [5] });
    await r.plant({ q: 'shop', ts: NOW - 2 * HOUR, ids: [6], origin: 'shop-watch-poe1' });
    await r.plant({ q: 'scan', ts: NOW - 2 * HOUR, ids: [7], origin: 'scanner-poe1' });
    await settleStore(
      r.test.mono,
      r.test.store.scanner.record({
        scannedAtMs: NOW - HOUR,
        league: WORLD.league,
        queryId: QueryIdSchema.parse('h3'),
        asked: 1,
        alive: 1,
        complete: true,
        vanished: [],
      }),
    );

    expect(await r.tick()).toBe('changed');

    expect(r.sent()).toEqual([
      ['h47', ...wide.slice(0, 10).map(idOf)],
      ['h1', idOf(2)],
      ['h3', idOf(3)],
    ]);
  });
});
