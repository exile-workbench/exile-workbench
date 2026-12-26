// @layer unit. The reserved background search (R34): AC65 one slot of 8, AC66 the grant-time check, AC67 a restart, AC68 any demand.
import type { Priority } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeClock, type FakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createRng } from '../testing/fake-server.ts';
import { createFakeStore } from '../testing/fake-store.ts';
import { createBackgroundCeiling } from './background-ceiling.ts';
import { createBackgroundReserve, type BackgroundReserve } from './background-reserve.ts';
import { createBank, type CoreBank } from './bank.ts';
import { createBankPersistence } from './bank-persistence.ts';
import { createFamilyLimiter } from './family-limiter.ts';
import { createPump } from './pump.ts';
import { encodeSnapshot } from './snapshot.ts';
import type { Grant, TransportIdentity } from './types.ts';
import { createWindow } from './window.ts';

const OWN: TransportIdentity = { id: 'own', account: 'home#1', exit: 'direct' } as const;
const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
const SHOP = 'shop';
const MARKET = 'market';
const HOUR_MS = 3_600_000;
const START_MS = 10_000_000;
const WALL_START_MS = 1_800_000_000_000;
/** The cold search seed (1 per 5000 ms, pad 500 ms): a request this far apart waits for nothing. */
const STEP_MS = 6_000;

type Rig = { readonly clock: FakeClock; readonly bank: CoreBank };

/** A bank over a store holding `snapshot`; its clock starts at `START_MS`. */
const makeBank = async (o: {
  readonly keep?: readonly string[];
  readonly snapshot?: string;
}): Promise<Rig> => {
  const clock = createFakeClock({ wallMs: WALL_START_MS });
  clock.advance(START_MS);
  const store = createFakeStore({ clock });
  if (o.snapshot !== undefined) {
    store.scriptRead([
      { ok: true, value: { snapshots: { own: o.snapshot }, histories: {}, incidents: {} } },
    ]);
  }
  const { mono, wall } = clock;
  const log = createFakeLog();
  const identities = [OWN, A1];
  const bank = await createBank({
    identities,
    mono,
    wall,
    log,
    persistence: createBankPersistence({ store, mono, wall, log, identities }),
    backgroundEnabled: () => true,
  });
  if (o.keep !== undefined) {
    bank.keepBackgroundSearch('own', o.keep);
  }
  return { clock, bank };
};

const keeping = (): BackgroundReserve => {
  const reserve = createBackgroundReserve();
  reserve.keep('own', [SHOP]);
  return reserve;
};

type Ask = {
  readonly origin: string;
  readonly identity?: string;
  readonly priority?: Priority;
};

const ask = async (rig: Rig, o: Ask): Promise<Grant> => {
  const { origin, identity = 'own', priority = 'background' } = o;
  const grant = rig.bank.acquire(
    { identity, family: 'search', priority, origin },
    new AbortController().signal,
  );
  await rig.clock.advanceSettled(0);
  return await grant;
};

const wordOf = (grant: Grant): string => (grant.kind === 'refused' ? grant.reason : grant.kind);

/** One search of each ask in turn, `STEP_MS` apart: `granted` or the refusal's reason. */
const asks = async (rig: Rig, list: readonly Ask[]): Promise<readonly string[]> => {
  const answers: string[] = [];
  for (const one of list) {
    answers.push(wordOf(await ask(rig, one)));
    await rig.clock.advanceSettled(STEP_MS);
  }
  return answers;
};

const times = <T>(count: number, one: T): readonly T[] => Array.from({ length: count }, () => one);

const granted = (count: number): readonly string[] => times(count, 'granted');

/** An `own` snapshot saved at the start instant with `count` background searches of half an hour before. */
const savedRow = (count: number): string =>
  JSON.stringify(
    encodeSnapshot(
      {
        families: new Map(),
        history: null,
        backgroundSearchesMs: Array.from(
          { length: count },
          (_, i) => START_MS - HOUR_MS / 2 + i * STEP_MS,
        ),
        incidents: [],
      },
      WALL_START_MS + START_MS,
      START_MS,
    ).snapshot,
  );

describe('background reserve', () => {
  it('with the own slot kept for the shop the 8th market search is refused background-ceiling until the first of the 7 ages out, the shop takes the 8th, click and agent are granted and the status reads 8 of 8', async () => {
    const rig = await makeBank({ keep: [SHOP] });
    expect(await asks(rig, times(7, { origin: MARKET }))).toEqual(granted(7));
    expect(await ask(rig, { origin: MARKET })).toEqual({
      kind: 'refused',
      reason: 'background-ceiling',
      retryAfterMs: HOUR_MS - 7 * STEP_MS,
    });
    // Review S1: the status names the kept slot and the market's wait, never "7 used, open".
    expect(rig.bank.status().backgroundSearches).toEqual({
      max: 8,
      periodSec: 3600,
      used: 7,
      reserved: 1,
      resetMs: HOUR_MS - 7 * STEP_MS,
    });

    expect(await asks(rig, [{ origin: SHOP }, { origin: SHOP }, { origin: MARKET }])).toEqual([
      'granted',
      'background-ceiling',
      'background-ceiling',
    ]);
    const interactive = [
      { origin: MARKET, priority: 'agent' },
      { origin: MARKET, priority: 'click' },
    ] as const;
    expect(await asks(rig, interactive)).toEqual(granted(2));
    expect(rig.bank.status().backgroundSearches).toMatchObject({ max: 8, used: 8 });
    expect(rig.bank.statusOf('a-1')?.backgroundSearches).toMatchObject({
      max: 8,
      used: 0,
      reserved: 0,
    });
  });

  it('the shop takes any free slot, all 8 when nobody else asks', async () => {
    const rig = await makeBank({ keep: [SHOP] });
    const answers = await asks(rig, times(9, { origin: SHOP }));
    expect(answers).toEqual([...granted(8), 'background-ceiling']);
  });

  it('another identity keeps all 8 for the market, and so does own with no reserve or an emptied one', async () => {
    const market = [...granted(8), 'background-ceiling'];
    const other = await makeBank({ keep: [SHOP] });
    expect(await asks(other, times(9, { origin: MARKET, identity: 'a-1' }))).toEqual(market);

    for (const o of [{ keep: [] }, {}]) {
      const rig = await makeBank(o);
      expect(await asks(rig, times(9, { origin: MARKET }))).toEqual(market);
    }
  });

  it('a slot kept after the bank started holds from the next search on', async () => {
    const rig = await makeBank({});
    expect(await asks(rig, times(7, { origin: MARKET }))).toEqual(granted(7));
    rig.bank.keepBackgroundSearch('own', [SHOP]);
    const answers = await asks(rig, [{ origin: MARKET }, { origin: SHOP }]);
    expect(answers).toEqual(['background-ceiling', 'granted']);
  });

  it('with 5 granted, 4 market and 2 shop searches admitted at one instant are checked again at grant: the market takes 2, the shop 1', async () => {
    const clock = createFakeClock({ wallMs: WALL_START_MS });
    const ceiling = createBackgroundCeiling(times(5, 0));
    const reserve = keeping();
    // A wide window held full for 1000 ms: all 6 are admitted (under the 1500 ms bound) and queued.
    const limiter = createFamilyLimiter({
      family: 'search',
      windows: [
        createWindow(
          { rule: 'Ip', max: 100, periodMs: 10_000, timeoutMs: 60_000 },
          times(88, 1000),
        ),
      ],
    });
    const pump = createPump({
      mono: clock.mono,
      limiterFor: () => limiter,
      ceilingFor: (identity, origin) => ceiling.reserving(reserve.heldFrom(identity, origin)),
      settle: async () => Promise.resolve(clock.mono.now()),
      backgroundEnabled: true,
    });
    const pending = Promise.all(
      [...times(4, MARKET), ...times(2, SHOP)].map(async (origin) =>
        wordOf(
          await pump.enqueue(
            { identity: 'own', family: 'search', priority: 'background', origin },
            new AbortController().signal,
          ),
        ),
      ),
    );
    await clock.advanceSettled(0);
    expect(pump.queued('own', 'search')).toBe(6);
    await clock.advanceSettled(1000);
    expect(await pending).toEqual([
      'granted',
      'granted',
      'background-ceiling',
      'background-ceiling',
      'granted',
      'background-ceiling',
    ]);
  });

  it('a restart keeps the rule: with 7 saved searches the market is refused and the shop granted', async () => {
    const rig = await makeBank({ keep: [SHOP], snapshot: savedRow(7) });
    expect(rig.bank.status().backgroundSearches.used).toBe(7);
    const answers = await asks(rig, [{ origin: MARKET }, { origin: SHOP }]);
    expect(answers).toEqual(['background-ceiling', 'granted']);
  });

  it('a restart with 8 saved searches refuses both until one ages out, when only the shop is granted', async () => {
    const rig = await makeBank({ keep: [SHOP], snapshot: savedRow(8) });
    const both = [{ origin: MARKET }, { origin: SHOP }];
    expect(await asks(rig, both)).toEqual(['background-ceiling', 'background-ceiling']);
    await rig.clock.advanceSettled(HOUR_MS / 2 - 2 * STEP_MS);
    expect(await asks(rig, both)).toEqual(['background-ceiling', 'granted']);
  });

  it('over 100 seeds of mixed demand no hour holds more than 8 grants or 7 of the market, and a shop with no grant in the last hour is never refused', () => {
    const stats = { marketRefused: 0, shopGranted: 0, shopRefused: 0 };
    const broken = { total: 0, market: 0, shop: 0 };
    for (let seed = 1; seed <= 100; seed += 1) {
      const rng = createRng(seed);
      const ceiling = createBackgroundCeiling();
      const reserve = keeping();
      const shopShare = rng();
      let grants: readonly { readonly at: number; readonly origin: string }[] = [];
      for (let at = 0; at < 24 * HOUR_MS; at += 1 + Math.floor(rng() * 600_000)) {
        const now = at;
        const origin = rng() < shopShare ? SHOP : MARKET;
        const view = ceiling.reserving(reserve.heldFrom('own', origin));
        grants = grants.filter((g) => g.at + HOUR_MS > now);
        const ofShop = grants.filter((g) => g.origin === SHOP).length;
        const answered = view.canGrant(now);
        broken.shop += Number(!answered && origin === SHOP && ofShop === 0);
        if (answered) {
          view.record(now);
          grants = [...grants, { at: now, origin }];
        }
        broken.total += Number(grants.length > 8);
        broken.market += Number(grants.filter((g) => g.origin === MARKET).length > 7);
        stats.marketRefused += Number(!answered && origin === MARKET);
        stats.shopGranted += Number(answered && origin === SHOP);
        stats.shopRefused += Number(!answered && origin === SHOP);
      }
    }
    expect(broken).toEqual({ total: 0, market: 0, shop: 0 });
    // Positive control: the demand closes the ceiling to both.
    expect(stats.marketRefused).toBeGreaterThan(0);
    expect(stats.shopGranted).toBeGreaterThan(0);
    expect(stats.shopRefused).toBeGreaterThan(0);
  });
});
