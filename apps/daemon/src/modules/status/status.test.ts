// @layer module. GET /status (S1 R18, R27, AC18, AC27): every answer is read through the strict Status schema, built with no store call per request, a throwing part shown as null.
// S17 R28 (AC27): ninja.uniquesAgeMs from the peer, rounded, never through the view.
import { fastify, type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Status } from '@exile-workbench/contracts';
import { CONTACT_WAITS_ERROR, NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import { createDaemonView, createStorePart } from '../../daemon-view.ts';
import type {
  BaseContext,
  DaemonView,
  ModuleRow,
  Peers,
  TradeStatusPart,
} from '../../define-module.ts';
import type { RegistryRow } from '../../modules.ts';
import { buildStatus, type StatusSources } from './build-status.ts';
import { statusModule } from './index.ts';
import {
  NO_GAME,
  contextOver,
  fakeClock,
  getStatus,
  m1,
  storePart,
  unused,
} from './status.testkit.ts';
import { useZodProvider } from '../../http/zod-provider.ts';

const ROWS = [
  { name: 'store', state: 'ready', error: null },
  { name: 'bank', state: 'ready', error: null },
  { name: 'status', state: 'ready', error: null },
] as const;

const sourcesFrom = (status: Status, overrides: Partial<StatusSources> = {}): StatusSources => ({
  daemon: () => status,
  config: () => status.config,
  session: () => status.session,
  store: () => status.store,
  bank: () => status.budget,
  modules: () => ROWS,
  workers: () => status.workers,
  ninja: () => status.ninja,
  game: () => status.game,
  violations: () => status.contracts.violations,
  ...overrides,
});

// The status route's builder over hand-made sources: S2's bank part is not in the skeleton context yet.
const serve = (sources: StatusSources): FastifyInstance => {
  const app = useZodProvider(fastify());
  app.get('/status', () => buildStatus(sources));
  return app;
};

const thrower = (message: string) => (): never => {
  throw new Error(message);
};

describe('status route', () => {
  it('1000 requests are 200 with 0 store calls, a throwing bank part gives budget null and the bank module failed, and a throwing store part gives store null', async () => {
    const fixture = m1();
    let storeCalls = 0;
    // S5's store: health() measures, so a call per request would show here.
    const store = createStorePart({
      health: () => {
        storeCalls += 1;
        return storePart(fixture);
      },
    });
    const rows: RegistryRow[] = [{ name: 'status', state: 'ready', error: null }];
    // The view as compose.ts builds it; the one measure runs off the request path.
    const view = createDaemonView({
      build: { version: '0.1.0', revision: 'abc1234' },
      clock: fakeClock,
      startedMono: 0,
      state: { port: 17_910, ready: true },
      rows,
      store,
    });
    store.refresh();
    const app = useZodProvider(fastify());
    await statusModule.start(contextOver(app, view), {});

    for (let index = 0; index < 1000; index += 1) {
      const { statusCode, status } = await getStatus(app);
      expect(statusCode).toBe(200);
      expect(status.store).toEqual(fixture.store);
    }
    expect(storeCalls).toBe(1);
    await app.close();

    const bankDown = serve(sourcesFrom(fixture, { bank: thrower('bank part broke') }));
    const bank = await getStatus(bankDown);
    expect(bank.statusCode).toBe(200);
    expect(bank.status.budget).toBeNull();
    expect(bank.status.store).toEqual(fixture.store);
    expect(bank.status.modules).toEqual([
      { name: 'store', state: 'ready', error: null },
      { name: 'bank', state: 'failed', error: 'bank part broke' },
      { name: 'status', state: 'ready', error: null },
    ]);
    await bankDown.close();

    const storeDown = serve(sourcesFrom(fixture, { store: thrower('store part broke') }));
    const down = await getStatus(storeDown);
    expect(down.statusCode).toBe(200);
    expect(down.status.store).toBeNull();
    expect(down.status.budget).toEqual(fixture.budget);
    expect(down.status.modules[0]).toEqual({
      name: 'store',
      state: 'failed',
      error: 'store part broke',
    });
    await storeDown.close();
  });

  it('an answer with a member the strict schema lacks fails the test at that member', async () => {
    const app = useZodProvider(fastify());
    app.get('/status', () => ({ ...m1(), extraMember: 1 }));

    await expect(getStatus(app)).rejects.toThrow(/extraMember/);
    await app.close();
  });

  it('the trade part sets session, a degraded archive shows in the trade row error, and an off trade row keeps its reason', async () => {
    const app = useZodProvider(fastify());
    const rows: { value: readonly ModuleRow[] } = {
      value: [
        { name: 'status', state: 'ready', error: null },
        { name: 'trade', state: 'ready', error: null },
      ],
    };
    const view = (): DaemonView => ({
      version: '0.1.0',
      revision: 'abc1234',
      port: 17_910,
      uptimeMs: 42,
      ready: true,
      store: null,
      modules: rows.value,
    });
    const part: { value: TradeStatusPart } = { value: { session: true, archiveDegraded: true } };
    const base = contextOver(app, view);
    const trade: { value: Readonly<Record<string, string>> } = { value: {} };
    const ctx: BaseContext = {
      ...base,
      settingsFile: { ...base.settingsFile, read: () => ({ v: 1, trade: trade.value }) },
      peers: {
        game: () => NO_GAME,
        recordViolation: () => undefined,
        bankStatus: () => null,
        tradeStatus: () => part.value,
      },
    };
    await statusModule.start(ctx, {});

    const degraded = (await getStatus(app)).status;
    expect(degraded.session).toBe(true);
    expect(degraded.modules).toEqual([
      { name: 'status', state: 'ready', error: null },
      { name: 'trade', state: 'ready', error: 'archive degraded' },
    ]);
    expect(degraded).not.toHaveProperty('sessionRefused');
    part.value = { session: false, archiveDegraded: false, sessionRefused: true };
    // PROPOSED 11.12.2026: a stored cookie the site refused is sent apart from no cookie.
    expect((await getStatus(app)).status.sessionRefused).toBe(true);
    part.value = { session: false, archiveDegraded: false };
    expect((await getStatus(app)).status.modules[1]).toEqual({
      name: 'trade',
      state: 'ready',
      error: null,
    });
    rows.value = [
      { name: 'status', state: 'ready', error: null },
      { name: 'trade', state: 'off', error: NO_CONTACT_ERROR },
    ];
    part.value = { session: false, archiveDegraded: true };
    expect((await getStatus(app)).status.modules[1]).toEqual({
      name: 'trade',
      state: 'off',
      error: NO_CONTACT_ERROR,
    });
    // The daemon reads the e-mail at its start alone: one saved since waits, and none is asked for again.
    trade.value = { contact: 'me@example.com' };
    expect((await getStatus(app)).status.modules[1]?.error).toBe(CONTACT_WAITS_ERROR);
    trade.value = { contact: '' };
    expect((await getStatus(app)).status.modules[1]?.error).toBe(NO_CONTACT_ERROR);
    await app.close();
  });

  it('config.accountName is the first listed own account, empty when none is listed', async () => {
    const view: DaemonView = {
      version: '0.1.0',
      revision: 'abc1234',
      port: 17_910,
      uptimeMs: 1,
      ready: true,
      store: null,
      modules: [],
    };
    const listed = useZodProvider(fastify());
    await statusModule.start(
      { ...contextOver(listed, () => view), ownAccounts: () => ['Me#1', 'Alt#2'] },
      {},
    );
    const none = useZodProvider(fastify());
    await statusModule.start(
      contextOver(none, () => view),
      {},
    );

    expect((await getStatus(listed)).status.config.accountName).toBe('Me#1');
    expect((await getStatus(none)).status.config.accountName).toBe('');
    await Promise.all([listed.close(), none.close()]);
  });

  it('the registered module answers a strict Status from the skeleton context, open without a token', async () => {
    const app = useZodProvider(fastify());
    const view: DaemonView = {
      version: '0.1.0',
      revision: 'abc1234',
      port: 17_910,
      uptimeMs: 42,
      ready: true,
      store: null,
      modules: [{ name: 'status', state: 'ready', error: null }],
    };
    const ctx: BaseContext = {
      ...contextOver(app, () => view),
      peers: {
        game: () => ({ running: true, reportedAtMs: 1_800_000_000_000, game: 'poe2' }),
        recordViolation: () => undefined,
        bankStatus: () => null,
      },
    };
    await statusModule.start(ctx, {});

    const { statusCode, status } = await getStatus(app);

    expect(statusCode).toBe(200);
    expect(status).toEqual<Status>({
      ok: true,
      version: '0.1.0',
      revision: 'abc1234',
      protocol: 1,
      uptimeMs: 42,
      ready: true,
      config: { port: 17_910, poe2League: '', accountName: '' },
      session: false,
      store: null,
      modules: [{ name: 'status', state: 'ready', error: null }],
      workers: [],
      ninja: null,
      liquidity: null,
      budget: null,
      paused: null,
      game: { running: true, reportedAtMs: 1_800_000_000_000, game: 'poe2' },
      contracts: { violations: {} },
    });
    await app.close();
  });
});

describe('status', () => {
  const VIEW: DaemonView = {
    version: '0.1.0',
    revision: 'abc1234',
    port: 17_910,
    uptimeMs: 42,
    ready: true,
    store: null,
    modules: [],
  };
  const ninjaPart = async (ninja?: NonNullable<Peers['ninja']>): Promise<Status['ninja']> => {
    const app = useZodProvider(fastify());
    const base = contextOver(app, () => VIEW);
    await statusModule.start({ ...base, peers: { ...base.peers, ...(ninja && { ninja }) } }, {});
    const { status } = await getStatus(app);
    await app.close();
    return status.ninja;
  };
  const peerOf = (ages: Pick<NonNullable<Peers['ninja']>, 'passAgeMs' | 'uniquesAgeMs'>) => ({
    view: unused,
    rateTableOf: unused,
    priceExchange: unused,
    toAgentRates: unused,
    ...ages,
  });

  it('ninja carries uniquesAgeMs rounded from the peer, null when the peer answers null, null ninja without the peer, with 0 store calls, lastReadMonoMs unchanged and 0 runNow calls', async () => {
    // The peer's view is the one read that marks interest, reads the store or calls runNow (S8 R16): it throws here,
    // so a status read through it would null the part. The ages are read once each per request.
    const calls = { passAgeMs: 0, uniquesAgeMs: 0 };
    const live = peerOf({
      passAgeMs: () => {
        calls.passAgeMs += 1;
        return null;
      },
      uniquesAgeMs: () => {
        calls.uniquesAgeMs += 1;
        return 60_000.6;
      },
    });
    expect(await ninjaPart(live)).toStrictEqual({ passAgeMs: null, uniquesAgeMs: 60_001 });
    expect(calls).toStrictEqual({ passAgeMs: 1, uniquesAgeMs: 1 });
    const fractional = peerOf({ passAgeMs: () => 5.4, uniquesAgeMs: () => 1_234.5 });
    expect(await ninjaPart(fractional)).toStrictEqual({ passAgeMs: 5, uniquesAgeMs: 1_235 });
    const none = peerOf({ passAgeMs: () => 7, uniquesAgeMs: () => null });
    expect(await ninjaPart(none)).toStrictEqual({ passAgeMs: 7, uniquesAgeMs: null });
    expect(await ninjaPart()).toBeNull();
  });
});
