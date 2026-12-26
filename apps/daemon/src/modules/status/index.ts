// The status module (S1 R18, R19, R26): GET /status, open without a token, the strict Status built from in-memory reads, and the module's violation ledger.
import {
  ApiErrorSchema,
  isPlainEmail,
  StatusSchema,
  type Status,
} from '@exile-workbench/contracts';
import { CONTACT_WAITS_ERROR, NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import {
  defineModule,
  type BaseContext,
  type ModuleRow,
  type Peers,
  type TradeStatusPart,
} from '../../define-module.ts';
import { createFsAdapter } from '../../adapters/fs.ts';
import { buildStatus, type StatusSources } from './build-status.ts';
import { logFilesOf, registerHubLogsRoutes } from './routes-hub-logs.ts';
import { createViolationLedger, type ViolationLedger } from './violations.ts';

/** The one member read of the published settings.json. */
const SavedContactSchema = z.looseObject({ trade: z.looseObject({ contact: z.string() }) });

/** Adds GET /status; the guards leave this one route open (ADR-0009). */
const serveStatus = (routes: FastifyInstance, sources: StatusSources): void => {
  routes
    .withTypeProvider<ZodTypeProvider>()
    .get(
      '/status',
      { schema: { response: { ...GUARD_REPLIES, 200: StatusSchema, 500: ApiErrorSchema } } },
      () => buildStatus(sources),
    );
};

/** S3 R25: a degraded archive shows in the trade row's error. A row with its own error keeps it. */
const withTradeArchive = (
  rows: readonly ModuleRow[],
  trade: TradeStatusPart | undefined,
): readonly ModuleRow[] =>
  trade?.archiveDegraded === true
    ? rows.map((row) =>
        row.name === 'trade' && row.error === null ? { ...row, error: 'archive degraded' } : row,
      )
    : rows;

/** S3 R3: the trade module reads its contact at the start alone, so one saved since then waits for the next. */
const withSavedContact = (rows: readonly ModuleRow[], doc: unknown): readonly ModuleRow[] => {
  const saved = SavedContactSchema.safeParse(doc);
  return saved.success && isPlainEmail(saved.data.trade.contact)
    ? rows.map((row) =>
        row.name === 'trade' && row.error === NO_CONTACT_ERROR
          ? { ...row, error: CONTACT_WAITS_ERROR }
          : row,
      )
    : rows;
};

const wholeMs = (ms: number | null): number | null => (ms === null ? null : Math.round(ms));

// S8 R33, spec Q9: null without either ninja peer; with ninja-poe1 alone the PoE2 ages read null (S23 R26). The
// monotonic clock reads fractional ms, Status holds whole ones.
const ninjaOf = (peers: Peers): Status['ninja'] => {
  if (peers.ninja === undefined && peers.ninjaPoe1 === undefined) {
    return null;
  }
  // S17 R28: uniquesAgeMs only, never the view: no interest mark and no runNow.
  const passAgeMs = peers.ninja?.passAgeMs() ?? null;
  const uniquesAgeMs = peers.ninja?.uniquesAgeMs() ?? null;
  const poe1 = peers.ninjaPoe1?.passAgeMs();
  return {
    passAgeMs: wholeMs(passAgeMs),
    uniquesAgeMs: wholeMs(uniquesAgeMs),
    // S23 R26: absent while no ninja-poe1 module runs (D-S23X-3).
    ...(poe1 === undefined ? {} : { poe1PassAgeMs: wholeMs(poe1) }),
  };
};

// What the context offers: the bank through its peer (null with no bank), the jobs and the ninja part through their peers (S8).
const skeletonSources = (
  ctx: Pick<
    BaseContext,
    'daemon' | 'peers' | 'trade' | 'poe2League' | 'leagueOf' | 'ownAccounts' | 'settingsFile'
  >,
  ledger: ViolationLedger,
): StatusSources => ({
  daemon: () => ctx.daemon.view(),
  config: () => ({
    port: ctx.daemon.view().port,
    poe2League: ctx.poe2League() ?? '',
    // S25 R11: '' when none is set. The root always sets leagueOf; a context without it is PoE2 only (D-S25-4).
    ...(ctx.leagueOf === undefined ? {} : { poe1League: ctx.leagueOf('poe1') ?? '' }),
    // S1 config keeps one name: the first listed own account.
    accountName: ctx.ownAccounts()[0] ?? '',
  }),
  session: () => ctx.peers.tradeStatus?.().session ?? false,
  sessionRefused: () => ctx.peers.tradeStatus?.().sessionRefused,
  store: () => ctx.daemon.view().store,
  storePoe1: () => ctx.daemon.view().storePoe1,
  plugins: () => ctx.daemon.view().plugins,
  bank: () => ctx.peers.bankStatus(),
  modules: () =>
    withSavedContact(
      withTradeArchive(ctx.daemon.view().modules, ctx.peers.tradeStatus?.()),
      ctx.settingsFile.read(),
    ),
  workers: () => ctx.peers.workers?.() ?? [],
  ninja: () => ninjaOf(ctx.peers),
  // S13 R40: the drain's memory, null without the liquidity peer.
  liquidity: () => ctx.peers.liquidity?.status() ?? null,
  // S30 R1: PoE1's drain, null with none, the member left out without the peer.
  liquidityPoe1: () =>
    ctx.peers.liquidityFor === undefined
      ? undefined
      : (ctx.peers.liquidityFor('poe1')?.status() ?? null),
  // S16 R37: the settings module's league watches, left out without it.
  leagues: () => ctx.peers.leagues?.(),
  game: () => ctx.peers.game(),
  violations: ledger.read,
  agent: () => ctx.peers.agentStatus?.(),
});

// S15a R1, D-S15a-7: the Run screens serve both games.
const RUN_GAMES = ['poe1', 'poe2'] as const;

export const statusModule = defineModule({
  name: 'status',
  dependsOn: ['presence'],
  settings: z.strictObject({}),
  optional: false,
  register: async (ctx) => {
    const ledger = createViolationLedger({ clock: ctx.clock, logger: ctx.logger });
    const sources = skeletonSources(ctx, ledger);
    serveStatus(ctx.routes, sources);
    // S15a R1, R17: the Run screens Status and Logs, and the logs routes over the daemon's day files.
    ctx.hub.screen({ id: 'status', section: 'run', title: 'Status', games: RUN_GAMES, noData: {} });
    ctx.hub.screen({ id: 'logs', section: 'run', title: 'Logs', games: RUN_GAMES, noData: {} });
    await registerHubLogsRoutes(ctx.routes, { files: logFilesOf(createFsAdapter(), ctx.dataDir) });
    // S34 R10, D-S34-7: /v1/status reads this one builder, never a second status.
    return { provides: { recordViolation: ledger.record, statusNow: () => buildStatus(sources) } };
  },
});
