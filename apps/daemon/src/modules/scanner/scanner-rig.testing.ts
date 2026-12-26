// Test rig (S29 Task 8): the scanner tick over a real test store with planted fetch lines and the real PoE1 client on a
// scripted transport that answers every asked id, the gone ones as null and the skipped ones not at all.
import {
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import type { ScanVanish } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { createTradeClient, type BankRequest, type Grant } from '@exile-workbench/trade';
import { fakeClientDeps, gameHarness } from '@exile-workbench/trade/testing';
import type { TickOutcome } from '@exile-workbench/workers';
import { migrationFolders } from '../../migration-folders.ts';
import { settleStore } from '../../store-drive.testing.ts';
import { scannerTick, type ScannerTickDeps } from './tick.ts';

export const WORLD = {
  league: LeagueIdSchema.parse('Mercenaries'),
  now: 1_796_040_000_000,
} as const;
export const HOUR = 3_600_000;
export const idOf = (n: number): ListingId =>
  ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

type Planted = {
  readonly q: string;
  readonly ts: number;
  /** In result order: an id's place is its result index. */
  readonly ids: readonly number[];
  readonly origin?: string;
};

const entryOf = (id: string) => ({
  id,
  listing: {
    price: { type: '~price', amount: 2, currency: 'divine' },
    account: { name: 'Seller1#0001' },
  },
  item: { name: '', typeLine: 'Amulet', baseType: 'Amulet' },
});

const bodyOf = (entries: readonly (ReturnType<typeof entryOf> | null)[]): string =>
  JSON.stringify({ result: entries });

/** One archived fetch answer, its rows written by the store's own ingest. The memory archive takes PoE2 records only. */
const plant = async (test: TestStore, o: Planted): Promise<void> => {
  const body = bodyOf(o.ids.map((n) => entryOf(idOf(n))));
  const appended = await settleStore(
    test.mono,
    test.store.archive.append(
      {
        v: 1,
        id: `${o.q}-${String(o.ts)}`,
        ts: o.ts,
        durationMs: 1,
        game: 'poe2',
        kind: 'fetch',
        identity: 'own',
        priority: 'click',
        origin: o.origin ?? 'overlay',
        league: WORLD.league,
        queryId: QueryIdSchema.parse(o.q),
        parentId: null,
        chunk: null,
        method: 'GET',
        url: '/api/trade/fetch/x',
        requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
        requestBody: null,
        status: 200,
        responseHeaders: {},
        body,
        bodyBase64: null,
        bodyBytes: body.length,
        outcome: 'ok',
      },
      new AbortController().signal,
    ),
  );
  if (!appended.ok) {
    throw new Error(`plant: ${appended.error.cause}`);
  }
  // The row op was queued after the line resolved.
  await test.mono.advanceAsync(0);
};

const askedIds = (path: string): readonly string[] =>
  (path.split('?')[0] ?? '').replace('/api/trade/fetch/', '').split(',');

/** The PoE1 client whose bank refuses every acquire from `refuseFrom` on. */
const clientRig = () => {
  const gone = new Set<string>();
  const skipped = new Set<string>();
  const bank = { grants: 0, refuseFrom: Number.POSITIVE_INFINITY };
  const { transport, archive, clock } = gameHarness('poe1', async (request) =>
    Promise.resolve({
      ok: true,
      value: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: new TextEncoder().encode(
          bodyOf(
            askedIds(request.path)
              .filter((id) => !skipped.has(id))
              .map((id) => (gone.has(id) ? null : entryOf(id))),
          ),
        ),
      },
    }),
  );
  const requests: BankRequest[] = [];
  const acquire = async (request: BankRequest): Promise<Grant> => {
    requests.push(request);
    bank.grants += 1;
    return Promise.resolve(
      bank.grants >= bank.refuseFrom
        ? { kind: 'refused', retryAfterMs: 1000, reason: 'background-wait' }
        : { kind: 'granted' },
    );
  };
  const client = createTradeClient(
    fakeClientDeps({ transport, bank: { acquire, observe: () => undefined }, archive, clock }),
    { game: 'poe1' },
  );
  return { client, gone, skipped, bank, requests, transport, archive };
};

export const scannerRig = () => {
  const test = createTestStore({ folders: migrationFolders(), now: WORLD.now });
  const { client, gone, skipped, bank, requests, transport, archive } = clientRig();
  const time: { now: number } = { now: WORLD.now };
  const logs: Readonly<Record<string, unknown>>[] = [];
  const log = (fields: Readonly<Record<string, unknown>>): void => {
    logs.push(fields);
  };
  const tick = async (over: Partial<ScannerTickDeps> = {}): Promise<TickOutcome> =>
    settleStore(
      test.mono,
      scannerTick({
        store: test.store.scanner,
        fetch: () => client.fetch,
        enabled: () => true,
        league: () => WORLD.league,
        ownAccounts: () => [],
        clock: { nowMs: () => time.now },
        log: { info: log, warn: log },
        ...over,
      })(new AbortController().signal),
    );
  /** The asked ids of each send, its query id first. */
  const sent = (): readonly (readonly string[])[] =>
    transport.calls.map((call) => [
      new URLSearchParams(call.path.split('?')[1] ?? '').get('query') ?? '',
      ...askedIds(call.path),
    ]);
  const vanishes = (): readonly ScanVanish[] => {
    const read = test.store.scanner.vanishes(WORLD.league, 0);
    return read.ok ? read.value : [];
  };
  const { records } = archive;
  const close = async (): Promise<void> => test.store.close();
  const planted = async (o: Planted): Promise<void> => plant(test, o);
  return {
    ...{ test, gone, skipped, bank, time, requests, records, logs },
    ...{ tick, sent, vanishes, plant: planted, close },
  };
};
