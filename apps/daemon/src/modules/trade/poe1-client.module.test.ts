// @layer module. S22 R9, R12 (and S25 AC8, owed): the trade module's peer tradeFor(game), the PoE1 client over the one transport, session and bank peers, its records in the real PoE1 archive of the test store pair.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir and reads the archive files back
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Game } from '@exile-workbench/contracts';
import type { Archive } from '@exile-workbench/store';
import { filesUnder, fullSchemaFolders, openTestStorePair } from '@exile-workbench/store/testing';
import type { Grant, SessionStore, TradeTransport, TransportRequest } from '@exile-workbench/trade';
import { tapeAnswer } from '@exile-workbench/trade/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { tradeModule } from './index.ts';

// A POESESSID of the cookie's form (32 hex): the session route refuses any other (S16 R44).
const SAVED_SESSION = '0123456789abcdef0123456789abcdef';

const OWN = { id: 'own', account: null, exit: 'direct' } as const;
const SECURABLE = '{"query":{"status":{"option":"securable"},"type":"Opal Ring"}}';
const POE1_SEARCH = 'packages/contracts/fixtures/trade/poe1-search.json';
const UNAUTHORIZED = 'packages/trade/src/client/fixtures/synthetic/synthetic-401.json';

// The given tape on /api/trade/, trade2's recorded leagues answer (the start read) on every other path.
const answeringTransport = (sent: TransportRequest[], poe1Tape: string): TradeTransport => ({
  identity: OWN,
  send: async (req) => {
    sent.push(req);
    return Promise.resolve({
      ok: true,
      value: tapeAnswer(
        req.path.startsWith('/api/trade/')
          ? poe1Tape
          : 'packages/contracts/fixtures/trade2/r1.json',
      ),
    });
  },
});

const session = (): SessionStore => ({
  save: async () => Promise.resolve({ ok: true, value: undefined }),
  source: async () => Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
});

const contextOf = (o: {
  readonly poe2: Archive;
  readonly poe1: Archive | null;
  readonly sent: TransportRequest[];
  readonly grants: string[];
  /** The tape the transport answers on /api/trade/: PoE1's search answer by default. */
  readonly poe1Tape?: string;
}): BaseContext => {
  const poe2Store = storeWith(o.poe2);
  const poe1Store = o.poe1 === null ? null : storeWith(o.poe1);
  return testModuleContext('trade', {
    store: poe2Store,
    storeFor: (game: Game) => {
      if (game === 'poe2') {
        return { ok: true, value: poe2Store };
      }
      return poe1Store === null
        ? { ok: false, error: { code: 'store.unavailable', game } }
        : { ok: true, value: poe1Store };
    },
    leagueOf: () => null,
    trade: {
      transports: [answeringTransport(o.sent, o.poe1Tape ?? POE1_SEARCH)],
      session: session(),
      ownError: null,
      ninja: null,
    },
    peers: {
      ...basePeers(),
      bankAcquire: async (req): Promise<Grant> => {
        o.grants.push(req.family);
        return Promise.resolve({ kind: 'granted' });
      },
      bankObserve: () => ({ observed: true, burned: 0 }),
    },
  });
};

const call = () =>
  ({ priority: 'click', origin: 'test', signal: new AbortController().signal }) as const;

type Started = Awaited<ReturnType<typeof tradeModule.start>>;

/** One PoE1 search through a module on a fresh store pair, and a second module whose PoE1 store is down; read-only to the tests. */
type World = {
  readonly dataDir: string;
  readonly searched: boolean | undefined;
  readonly sent: readonly TransportRequest[];
  readonly grants: readonly string[];
  readonly started: Started;
  readonly noPoe1: Started;
};

describe('AC7: tradeFor per game, the PoE1 client over the one transport and its records in the PoE1 archive', () => {
  const held: { world?: World } = {};
  const world = (): World => {
    if (held.world === undefined) {
      throw new Error('beforeAll did not build the world');
    }
    return held.world;
  };

  beforeAll(async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-trade-poe1-client-'));
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    const sent: TransportRequest[] = [];
    const grants: string[] = [];
    const started = await tradeModule.start(
      contextOf({ poe2: pair.poe2.archive, poe1: pair.poe1.archive, sent, grants }),
      { contact: 'user@example.com' },
    );
    const searched = await started.provides
      ?.tradeFor?.('poe1')
      ?.search({ ...call(), league: 'Mercenaries', body: SECURABLE });
    const noPoe1 = await tradeModule.start(
      contextOf({ poe2: pair.poe2.archive, poe1: null, sent: [], grants: [] }),
      { contact: 'user@example.com' },
    );
    await started.stop?.();
    await noPoe1.stop?.();
    await pair.close();
    held.world = { dataDir, searched: searched?.ok, sent, grants, started, noPoe1 };
  });

  afterAll(() => {
    if (held.world !== undefined) {
      rmSync(held.world.dataDir, { recursive: true, force: true });
    }
  });

  it('tradeFor poe1 searches on the PoE1 path after one search grant', () => {
    expect(world().searched).toBe(true);
    expect(world().sent.map((r) => r.path)).toContain('/api/trade/search/Mercenaries');
    expect(world().grants).toContain('search');
  });

  it('the PoE1 record lands in archive/poe1/trade-search/<day>.jsonl with game poe1 and the PoE1 url', () => {
    const poe1Root = join(world().dataDir, 'archive', 'poe1');

    const files = filesUnder(poe1Root);

    expect(files).toEqual([expect.stringMatching(/^trade-search\/\d{4}-\d{2}-\d{2}\.jsonl$/)]);
    const line = readFileSync(join(poe1Root, files[0] ?? ''), 'utf8');
    expect(line).toContain('"game":"poe1"');
    expect(line).toContain('"url":"/api/trade/search/Mercenaries"');
  });

  it('archive/poe2 holds only trade2 streams', () => {
    const poe2Files = filesUnder(join(world().dataDir, 'archive', 'poe2'));

    expect(poe2Files.every((f) => f.startsWith('trade2-'))).toBe(true);
  });

  it("the PoE1 answer's rate headers are the search family's on the one tap (R12)", () => {
    expect(world().started.provides?.tradeRateHeaders?.('search')).toEqual(
      expect.objectContaining({ 'x-rate-limit-policy': 'trade-search-request-limit' }),
    );
  });

  it('tradeFor poe2 is peers.trade2', () => {
    expect(world().started.provides?.tradeFor?.('poe2')).toBe(world().started.provides?.trade2);
  });

  it('with storeFor poe1 an Err, tradeFor poe1 answers undefined and tradeFor poe2 is still peers.trade2', () => {
    const { noPoe1 } = world();

    expect(noPoe1.provides?.tradeFor?.('poe1')).toBeUndefined();
    expect(noPoe1.provides?.tradeFor?.('poe2')).toBe(noPoe1.provides?.trade2);
  });
});

describe('the PoE1 session verdict in /status (R25)', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The module started on a fresh store pair, its PoE1 client refused once by GGG's 401.
  const refusedPoe1 = async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-trade-poe1-session-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    const ctx = contextOf({
      poe2: pair.poe2.archive,
      poe1: pair.poe1.archive,
      sent: [],
      grants: [],
      poe1Tape: UNAUTHORIZED,
    });
    const started = await tradeModule.start(ctx, { contact: 'user@example.com' });
    await started.provides?.tradeFor?.('poe1')?.search({
      ...call(),
      league: 'Mercenaries',
      body: SECURABLE,
    });
    return {
      ctx,
      started,
      close: async () => {
        await started.stop?.();
        await pair.close();
      },
    };
  };

  it('a PoE1 401 reads /status session false', async () => {
    const r = await refusedPoe1();

    const poe1Session = r.started.provides?.tradeFor?.('poe1')?.status().session;
    const session = r.started.provides?.tradeStatus?.().session;
    await r.close();

    expect(poe1Session).toBe('refused');
    expect(session).toBe(false);
  });

  it('a route save after a PoE1 401 reads /status session true and resets the PoE1 verdict', async () => {
    const r = await refusedPoe1();

    const saved = await r.ctx.routes.inject({
      method: 'POST',
      url: '/trade/session',
      payload: { poesessid: SAVED_SESSION },
    });
    const poe1Session = r.started.provides?.tradeFor?.('poe1')?.status().session;
    const session = r.started.provides?.tradeStatus?.().session;
    await r.close();

    expect(saved.statusCode).toBe(200);
    expect(poe1Session).toBe('unknown');
    expect(session).toBe(true);
  });
});
