// @layer unit. S37 AC16 (R11, 10.12.2026): a new league's pass (fewer than 3 earlier passes) is checked against the rates
// fallback's independent exalted per divine: more than 2x off is refused unstored, none held stores it unconfirmed.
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
/** The recorded divine-quoted Currency's exalted per divine (`core.rates.exalted`). */
const NINJA_RATE = 761.1;

/** One pass of the recorded divine-quoted Currency alone. */
const passOf = () => {
  const archive = durableArchive();
  const body = readFixture('packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json');
  const overview = parseJson(body, NinjaExchangeOverviewSchema, 'currency');
  if (!overview.ok) {
    throw new Error('the Currency fixture does not parse');
  }
  const answer = {
    type: 'Currency',
    body,
    overview: overview.value,
    ref: archive.append(body),
    wallMs: WALL_MS,
  } as const;
  return { league: LEAGUE, answers: [answer], missing: [] };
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

const harness = (o: {
  readonly earlier: number;
  readonly independentRate?: (league: typeof LEAGUE) => number | null;
  readonly historyFails?: boolean;
  readonly notBeforeMs?: number;
}) => {
  const fake = fakeStore([{ ok: true, value: { id: 9 } }]);
  const store =
    o.historyFails === true
      ? {
          ...fake.store,
          newest: () =>
            ({ ok: false, error: { code: 'store.read', detail: 'disk gone' } }) as const,
        }
      : fake.store;
  for (let id = 1; id <= o.earlier; id += 1) {
    fake.committed.push(
      earlierRow({ league: LEAGUE, id, divineChaos: 10.67, wallMs: WALL_MS, currencySha256: SHA }),
    );
  }
  const logs: Readonly<Record<string, unknown>>[] = [];
  const passStore = createPassStore({
    store,
    clock: { now: () => 50_000_000 },
    wallMs: () => WALL_MS + 1000,
    onStored: () => undefined,
    onHeld: () => undefined,
    logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
    independentRate: o.independentRate ?? null,
    notBeforeMs: () => o.notBeforeMs ?? null,
  });
  return { fake, logs, passStore };
};

describe('store pass new league check', () => {
  // S16 A16 (PoE2 1.0, 11.12.2026): passes of the same league name downloaded before the game's league epoch priced
  // another economy: they are no history, so the first 1.0 table is checked as a new league's, never settled by them.
  it('A16: three earlier passes before the league epoch are no history: the new-league check runs and refuses 3x off', async () => {
    const h = harness({
      earlier: 3,
      independentRate: () => NINJA_RATE * 3,
      notBeforeMs: WALL_MS + 1,
    });

    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('rate-refused');
    await flush();
    expect(h.fake.inserts).toHaveLength(0);

    const after = harness({
      earlier: 3,
      independentRate: () => NINJA_RATE * 3,
      notBeforeMs: WALL_MS - 3 * 3_600_000,
    });
    expect(after.passStore.submit(passOf(), 50_000_000)).toBe('pending');
  });

  it('A1: a first pass 3x over or under the independent rate is refused unstored, with the named reason logged', async () => {
    for (const independent of [NINJA_RATE * 3, NINJA_RATE / 3]) {
      const h = harness({ earlier: 0, independentRate: () => independent });

      expect(h.passStore.submit(passOf(), 50_000_000)).toBe('rate-refused');
      await flush();

      expect(h.fake.inserts).toHaveLength(0);
      expect(h.logs).toContainEqual({
        event: 'ninja.new-league-refused',
        league: LEAGUE,
        why: `poe.ninja's ${String(NINJA_RATE)} exalted per divine for ${LEAGUE} is more than 2x off the independent ${String(independent)} (GGG's digest or the trade exchange), with 0 earlier updates`,
      });
    }
  });

  it('a pass within 2x of the independent rate is stored unmarked', async () => {
    const h = harness({ earlier: 2, independentRate: () => 700 });

    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();

    expect(h.fake.inserts).toHaveLength(1);
    expect(tableOf(h.fake.inserts[0]?.prices).unconfirmed).toBeUndefined();
  });

  it('no independent rate held: stored, the table marked unconfirmed with its earlier passes', async () => {
    const h = harness({ earlier: 1, independentRate: () => null });

    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();

    expect(h.fake.inserts).toHaveLength(1);
    const table = tableOf(h.fake.inserts[0]?.prices);
    expect(table.unconfirmed).toEqual({ earlierPasses: 1 });
    expect(table.exaltedPerDivine).toBe(NINJA_RATE);
  });

  it('A3: a read that throws is no independent rate: stored unconfirmed, the throw logged', async () => {
    const thrown = harness({
      earlier: 0,
      independentRate: () => {
        throw new Error('fallback broke');
      },
    });
    expect(thrown.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();
    expect(tableOf(thrown.fake.inserts[0]?.prices).unconfirmed).toEqual({ earlierPasses: 0 });
    expect(thrown.logs).toContainEqual({
      event: 'ninja.independent-rate-unread',
      league: LEAGUE,
      cause: 'fallback broke',
    });
  });

  it('A4: from 3 earlier passes the independent rate is never read and the row is the one stored without the check', async () => {
    let reads = 0;
    const checked = harness({
      earlier: 3,
      independentRate: () => {
        reads += 1;
        return NINJA_RATE * 3;
      },
    });
    const unchecked = harness({ earlier: 3 });

    expect(checked.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    expect(unchecked.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();

    expect(reads).toBe(0);
    expect(checked.fake.inserts).toHaveLength(1);
    expect(checked.fake.inserts[0]?.prices).toBe(unchecked.fake.inserts[0]?.prices);
    expect(tableOf(checked.fake.inserts[0]?.prices).unconfirmed).toBeUndefined();
  });

  it('W8: a failed history read skips the check (D2): a 3x-off pass is stored unmarked and the rate never read', async () => {
    let reads = 0;
    const h = harness({
      earlier: 0,
      historyFails: true,
      independentRate: () => {
        reads += 1;
        return NINJA_RATE * 3;
      },
    });

    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();

    expect(reads).toBe(0);
    expect(h.fake.inserts).toHaveLength(1);
    expect(tableOf(h.fake.inserts[0]?.prices).unconfirmed).toBeUndefined();
  });

  // Release-day rehearsal: in a league's first hours the exalted per divine can move 2x within the hour the digest
  // lags, so refused passes repeat. Amendment 11.12.2026 (S37 R11 amendment, approved): the refusal no longer fails
  // the tick (ninja-job-rebase.test.ts), so passes repeat on the job's cadence and the warning fires once per change.
  it('repeated refusals warn once; a pass that agrees ends the refusal and the next refusal warns again', async () => {
    const rate = { now: NINJA_RATE * 3 };
    const h = harness({ earlier: 0, independentRate: () => rate.now });
    const refusals = (): number =>
      h.logs.filter((l) => l['event'] === 'ninja.new-league-refused').length;

    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('rate-refused');
    h.passStore.drop();
    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('rate-refused');
    h.passStore.drop();
    expect(refusals()).toBe(1);

    rate.now = NINJA_RATE;
    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('pending');
    await flush();
    expect(h.fake.inserts).toHaveLength(1);
    h.passStore.drop();

    rate.now = NINJA_RATE * 3;
    expect(h.passStore.submit(passOf(), 50_000_000)).toBe('rate-refused');
    expect(refusals()).toBe(2);
  });
});
