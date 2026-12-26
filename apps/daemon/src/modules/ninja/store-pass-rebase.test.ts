// @layer unit. S37 R11 (review NC1): a clamped exalted rate leaves only the exalted-quoted types out of the pass;
// the rest is stored, so the guarded row records core.raw and the next pass re-bases them again.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  parseJson,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { durableArchive, earlierRow, fakeStore } from './full-pass.testkit.ts';
import { createPassStore } from './store-pass.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const WALL_MS = 1_800_000_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';

/** The recorded divine-quoted Currency with its exalted rate at 8000 (over 10x of 761.1), its exalted line moved with it (review W1). */
const currencyAt8000 = () => {
  const parsed = parseJson(
    readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json'),
    NinjaExchangeOverviewSchema,
    'currency',
  );
  if (!parsed.ok) {
    throw new Error('the Currency fixture does not parse');
  }
  const lines = parsed.value.lines.map((line) =>
    line.id === 'exalted' ? { ...line, primaryValue: 1 / 8000 } : line,
  );
  return {
    ...parsed.value,
    core: { primary: 'divine', rates: { chaos: 10.67, exalted: 8000 } },
    lines,
  };
};

/** A Breach quoted in exalted: Breachstone at 1200 exalted. */
const exaltedBreach = () => ({
  core: { primary: 'exalted', rates: { chaos: 0.025, divine: 1 / 8000 } },
  lines: [{ id: 'stone', primaryValue: 1200, volumePrimaryValue: 5000 }],
  items: [{ id: 'stone', name: 'Breachstone' }],
});

/** One downloaded pass: the two answers, each archived at its own offset (a new pass = a new key). */
const passOf = (archive: ReturnType<typeof durableArchive>) => {
  const currency = currencyAt8000();
  const breach = exaltedBreach();
  const answer = <T>(type: 'Currency' | 'Breach', overview: T) => {
    const body = JSON.stringify(overview);
    return { type, body, overview, ref: archive.append(body), wallMs: WALL_MS } as const;
  };
  return {
    league: LEAGUE,
    answers: [answer('Currency', currency), answer('Breach', breach)],
    missing: [],
  };
};

const tableOf = (prices: string | undefined) => {
  const parsed = parseJson(prices ?? '', NinjaPriceTableSchema, 'prices');
  if (!parsed.ok) {
    throw new Error('the row prices do not parse');
  }
  return parsed.value;
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

describe('store pass re-base refusal', () => {
  it('NC1: after three rows at 761.1, a divine Currency at 8000 with an exalted Breach is stored once with Breach missing; the next pass re-bases Breach', async () => {
    const fake = fakeStore([
      { ok: true, value: { id: 4 } },
      { ok: true, value: { id: 5 } },
    ]);
    const earlier = (id: number) =>
      earlierRow({ league: LEAGUE, id, divineChaos: 10.67, wallMs: WALL_MS, currencySha256: SHA });
    fake.committed.push(earlier(1), earlier(2), earlier(3));
    const logs: Readonly<Record<string, unknown>>[] = [];
    const clock = { now: 50_000_000 };
    const passStore = createPassStore({
      notBeforeMs: () => null,
      independentRate: null,
      store: fake.store,
      clock: { now: () => clock.now },
      wallMs: () => WALL_MS + 1000,
      onStored: () => undefined,
      onHeld: () => undefined,
      logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
    });
    const archive = durableArchive();

    expect(passStore.submit(passOf(archive), clock.now)).toBe('pending');
    await flush();
    expect(fake.inserts).toHaveLength(1);
    const first = tableOf(fake.inserts[0]?.prices);
    expect(fake.inserts[0]?.missing).toBe('["Breach"]');
    expect(first.readTypes).toEqual(['Currency']);
    expect(first.rebaseRefused).toEqual({ exaltedPerDivine: 8000, types: ['Breach'] });
    expect(first.core?.exalted).toEqual({ raw: 8000, bound: 761.1 });
    expect(first.lines['Breachstone']).toBeUndefined();
    expect(logs).toContainEqual(
      expect.objectContaining({ event: 'ninja.rebase-refused', scope: 'types', types: ['Breach'] }),
    );

    // Pass 2: the stored row's core.raw 8000 is a history point now, so the guard keeps 8000 and Breach re-bases.
    const second = passOf(archive);
    passStore.submit(second, clock.now);
    passStore.submit(second, clock.now);
    await flush();
    expect(fake.inserts).toHaveLength(2);
    const table = tableOf(fake.inserts[1]?.prices);
    expect(fake.inserts[1]?.missing).toBe('[]');
    expect(table.rebased).toEqual({ exaltedPerDivine: 8000, types: ['Breach'] });
    expect(table.rebaseRefused).toBeUndefined();
    expect(table.lines['Breachstone']?.divines).toBe(1200 / 8000);
  });
});
