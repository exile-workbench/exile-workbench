// @layer unit. S29 R5, AC4: the peer the vanishes are read through, and the module with no PoE1 store.
import { QueryIdSchema } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { createJob, type InProcessSpec } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { scannerModule } from './index.ts';
import { idOf, WORLD } from './scanner-rig.testing.ts';

/** The jobs api: every defined spec kept, no engine ever woken. */
const jobsInto = (specs: InProcessSpec[]): BaseContext['jobs'] => ({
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
  state: {
    get: () => ({ ok: true, value: null }),
    put: () => undefined,
  },
});

/** One run whose one listing vanished at `ts`. */
const vanish = async (test: TestStore, o: { readonly ts: number; readonly listing: number }) =>
  settleStore(
    test.mono,
    test.store.scanner.record({
      scannedAtMs: o.ts,
      league: WORLD.league,
      queryId: QueryIdSchema.parse('q'),
      asked: 1,
      alive: 0,
      complete: true,
      vanished: [
        { listingId: idOf(o.listing), lastSeenAtMs: 1, askAmount: 2, askCurrency: 'divine' },
      ],
    }),
  );

describe('scannerFor', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('scannerFor poe1 vanishes of league since t answers the planted rows newer than t only, and scannerFor poe2 answers undefined', async () => {
    const test = createTestStore({ folders: migrationFolders() });
    opened.push(test);
    await vanish(test, { ts: 1000, listing: 1 });
    await vanish(test, { ts: 2000, listing: 2 });
    await vanish(test, { ts: 3000, listing: 3 });
    const specs: InProcessSpec[] = [];
    const ctx = testModuleContext('scanner', {
      storeFor: () => ({ ok: true, value: test.store }),
      leagueOf: () => WORLD.league,
      jobs: jobsInto(specs),
    });
    const started = await scannerModule.start(ctx, {});
    const read = started.provides?.scannerFor?.('poe1')?.vanishes(WORLD.league, 1000);
    expect(read?.ok === true ? read.value.map((v) => v.listingId) : null).toEqual([
      idOf(2),
      idOf(3),
    ]);
    expect(started.provides?.scannerFor?.('poe2')).toBeUndefined();
    expect(specs.map((s) => [s.name, s.enabled()])).toEqual([['scanner-poe1', false]]);
    await started.stop?.();
  });

  it('with the PoE1 store not open, or no scanner in it, the module defines no job and provides nothing', async () => {
    const older = testModuleContext('scanner').store;
    const stores: readonly BaseContext['storeFor'][] = [
      () => ({ ok: false, error: { code: 'store.unavailable', game: 'poe1' } }),
      () => ({ ok: true, value: older }),
      undefined,
    ];
    for (const storeFor of stores) {
      const specs: InProcessSpec[] = [];
      const ctx = testModuleContext('scanner', {
        ...(storeFor === undefined ? {} : { storeFor }),
        jobs: jobsInto(specs),
      });
      expect(await scannerModule.start(ctx, {})).toEqual({});
      expect(specs).toEqual([]);
    }
  });
});
