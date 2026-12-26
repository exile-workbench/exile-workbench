// @layer module. S28 R5, R9, R11, AC6, AC9: the registered sales-watch-poe1 job over the real PoE1 client and a real store per game.
import { CurrencyIdSchema } from '@exile-workbench/contracts';
import type { TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { ledgerOf, LEAGUES, salesRig, SOLD } from './sales-rig.testing.ts';

/** The still clock's wall time (module-context.testing.ts). */
const NOW = 1_800_000_000_000;
const HOUR_MS = 3_600_000;
const JOB = 'sales-watch-poe1';
const POE1_ON = { poe1Enabled: true } as const;

describe('sales-watch-poe1', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('with a baseline and an unsold own listing a fake history answer writes the ledger rows and stamps to state-poe1.db only', async () => {
    const pass = poe1PassOf(LEAGUES.poe1, NOW - HOUR_MS);
    const r = await salesRig(opened, {
      settings: POE1_ON,
      peers: {
        ninjaPoe1: {
          latest: (league) => (league === LEAGUES.poe1 ? pass : null),
          priors: () => [],
          asked: (league) => (league === LEAGUES.poe1 ? pass : null),
          passAgeMs: () => 0,
        },
        // R10: PoE1's job never reads PoE2's shop.
        shopWatch: {
          account: () => null,
          listings: () => {
            throw new Error('PoE2 shop read');
          },
          lastBaseline: () => {
            throw new Error('PoE2 shop read');
          },
        },
      },
    });
    expect(r.specs.map((s) => [s.name, s.game, s.presence, s.enabled()])).toEqual([
      ['sales-watch-poe2', 'poe2', { policy: 'ignore', unknown: 'run' }, false],
      [JOB, 'poe1', { policy: 'pause-while-other-game', unknown: 'run' }, true],
    ]);
    expect(r.specs[1]).toMatchObject({
      kind: 'in-process',
      intervalMs: 1_800_000,
      ceilingMs: 7_200_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 21_600_000,
    });

    expect(await r.tick(JOB)).toBe('changed');
    expect(r.sent).toEqual(['/api/trade/history/Mercenaries']);
    expect(r.acquired.map((a) => [a.family, a.priority, a.origin])).toEqual([
      ['history', 'background', 'sales-watch-poe1'],
    ]);
    expect(ledgerOf(r, 'poe1')).toEqual([3, 2]);
    expect(ledgerOf(r, 'poe2')).toEqual([0, 0]);
    // PoE1's rates: the divine of the stored pass, the chaos value by it.
    const page = r.stores.poe1.store.salesWatch.salesPage(LEAGUES.poe1, null, 10);
    const divine = pass.pass.rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? null;
    expect(divine).not.toBeNull();
    const row = page.ok ? page.value.rows.find((x) => x.listingId === SOLD[0]) : undefined;
    expect(row).toMatchObject({ rateDivine: divine, chaosValue: 3 * (divine ?? 0) });
    // The sold rule reads its own game's stamps.
    const sold = r.started.provides?.salesWatchFor?.('poe1')?.soldMap(LEAGUES.poe1);
    expect(sold?.ok === true && sold.value.size).toBe(2);
    const poe2Sold = r.started.provides?.salesWatch;
    expect(r.started.provides?.salesWatchFor?.('poe2')).toBe(poe2Sold);
    expect(r.logs.at(-1)).toMatchObject({
      game: 'poe1',
      line: 'sales-watch tick league=Mercenaries fetched=3 inserted=3 stamped=2',
    });
  });

  // The ask's mark by age is the ninja-poe1 peer's (its job.test.ts): here the tick reads the pass through `asked` once.
  it('rates of a pass older than 24 h read null and the pass is read as an ask: a divine sale then holds no chaos value and no rate, at 24 h exactly both', async () => {
    const rowAt = async (ageMs: number) => {
      const wanted: string[] = [];
      const pass = poe1PassOf(LEAGUES.poe1, NOW - ageMs);
      const r = await salesRig(opened, {
        settings: POE1_ON,
        peers: {
          ninjaPoe1: {
            latest: () => pass,
            priors: () => [],
            asked: () => {
              wanted.push('poe1');
              return pass;
            },
            passAgeMs: () => ageMs,
          },
        },
      });
      expect(await r.tick(JOB)).toBe('changed');
      const page = r.stores.poe1.store.salesWatch.salesPage(LEAGUES.poe1, null, 10);
      const row = page.ok ? page.value.rows.find((x) => x.listingId === SOLD[0]) : undefined;
      return {
        sold: [row?.priceAmount, row?.priceCurrency],
        priced: [row?.chaosValue !== null, row?.rateDivine !== null, row?.rateExalted],
        wanted: wanted.length,
      };
    };
    const sold = [3, 'divine'];
    expect(await rowAt(24 * HOUR_MS + 1)).toEqual({
      sold,
      priced: [false, false, null],
      wanted: 1,
    });
    expect(await rowAt(24 * HOUR_MS)).toEqual({ sold, priced: [true, true, null], wanted: 1 });
    expect(await rowAt(0)).toEqual({ sold, priced: [true, true, null], wanted: 1 });
  });

  it('no PoE1 league and no PoE1 client skip with their reason and send nothing', async () => {
    const leagueless = await salesRig(opened, {
      settings: POE1_ON,
      parts: { leagueOf: () => null },
    });
    expect(leagueless.specs.find((s) => s.name === JOB)?.enabled()).toBe(false);
    await leagueless.tick(JOB);
    expect(leagueless.sent).toEqual([]);
    expect(leagueless.logs).toEqual([
      expect.objectContaining({ line: 'sales-watch skipped reason=no-league', game: 'poe1' }),
    ]);

    // R9 "as S12c answers for the same cause": with no client the shared tick yields, with no line (D-S28X-4).
    const clientless = await salesRig(opened, {
      settings: POE1_ON,
      peers: { tradeFor: () => undefined },
    });
    expect(await clientless.tick(JOB)).toBe('yielded');
    expect(clientless.sent).toEqual([]);
    expect(ledgerOf(clientless, 'poe1')).toEqual([0, 0]);

    const shopless = await salesRig(opened, {
      settings: POE1_ON,
      peers: { shopWatchFor: () => undefined },
    });
    await shopless.tick(JOB);
    expect(shopless.logs.at(-1)).toMatchObject({
      line: 'sales-watch skipped reason=no-shop-watch',
    });
    expect(shopless.sent).toEqual([]);

    const storeless = await salesRig(opened, {
      settings: POE1_ON,
      parts: {
        storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
      },
    });
    expect(storeless.specs.map((s) => s.name)).toEqual(['sales-watch-poe2']);
    expect(storeless.started.provides?.salesWatchFor?.('poe1')).toBeUndefined();
  });
});
