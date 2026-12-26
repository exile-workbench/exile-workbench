// @layer module. S22 R2, AC2: a PoE1 and a PoE2 search on one identity take the one search limiter of the real bank: no PoE1 family, no game key.
import { describe, expect, it } from 'vitest';
import { createBank } from '../bank/bank.ts';
import { createBankPersistence } from '../bank/bank-persistence.ts';
import type { TransportIdentity } from '../bank/types.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import { createFakeLog } from '../testing/fake-log.ts';
import { createFakeStore } from '../testing/fake-store.ts';
import { createTradeClient } from './create.ts';
import { clickCall, fakeClientDeps, tapeAnswer } from './games.testing.ts';
import { createFakeTransport, createMemoryArchive } from './testing.ts';

const OWN: TransportIdentity = { id: 'own', account: 'acc', exit: 'direct' } as const;
const SECURABLE = '{"query":{"status":{"option":"securable"},"type":"Opal Ring"}}';
const STEP_MS = 100;
const MAX_WAIT_MS = 120_000;

describe('one bank for both games', () => {
  it("a poe1 search and a poe2 search acquired back to back on one identity take the one search limiter, the second waits on the first's window, the bank status shows one search family row, and the fake server sees the poe1 and poe2 paths", async () => {
    const clock = createFakeClock({ monoMs: 0, wallMs: 1_800_000_000_000 });
    const log = createFakeLog();
    const persistence = createBankPersistence({
      store: createFakeStore({ clock }),
      mono: clock.mono,
      wall: clock.wall,
      log,
      identities: [OWN],
    });
    const bank = await createBank({
      identities: [OWN],
      mono: clock.mono,
      wall: clock.wall,
      log,
      persistence,
      backgroundEnabled: () => false,
    });
    const sentAt: { readonly path: string; readonly atMs: number }[] = [];
    const answer = tapeAnswer('packages/contracts/fixtures/trade/poe1-search.json');
    const transport = createFakeTransport(async (req) => {
      sentAt.push({ path: req.path, atMs: clock.mono.now() });
      return Promise.resolve({ ok: true, value: answer });
    }, OWN);
    const parts = {
      transport,
      bank: {
        acquire: bank.acquire,
        observe: (o: Parameters<typeof bank.observe>[0]) => {
          bank.observe(o);
        },
      },
      archive: createMemoryArchive(),
      clock,
    };
    const poe1 = createTradeClient(fakeClientDeps(parts), { game: 'poe1' });
    const poe2 = createTradeClient(fakeClientDeps(parts), { game: 'poe2' });

    const first = poe1.search({ ...clickCall(), league: 'Mercenaries', body: SECURABLE });
    const second = poe2.search({ ...clickCall(), league: 'Mercenaries', body: SECURABLE });
    const settled = { second: false };
    second.then(
      () => {
        settled.second = true;
      },
      () => {
        settled.second = true;
      },
    );
    for (let waited = 0; !settled.second && waited < MAX_WAIT_MS; waited += STEP_MS) {
      await clock.advanceSettled(STEP_MS);
    }
    const results = await Promise.all([first, second]);

    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(sentAt.map((s) => s.path)).toEqual([
      '/api/trade/search/Mercenaries',
      '/api/trade2/search/poe2/Mercenaries',
    ]);
    expect(sentAt[0]?.atMs).toBe(0);
    expect(sentAt[1]?.atMs ?? 0).toBeGreaterThan(0);
    const status = bank.status();
    // One search row for both games, its spend counting both grants; no other family took either.
    expect(Object.keys(status.families).filter((family) => family.includes('search'))).toEqual([
      'search',
    ]);
    expect(status.families.search?.spend).toEqual({ test: 2 });
    const others = Object.entries(status.families).filter(([family]) => family !== 'search');
    expect(others.map(([, row]) => row?.spend)).toEqual(others.map(() => ({})));
    await bank.stop();
  });
});
