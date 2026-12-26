// The agent module (S34 R1, R2, R10; S35; S43 R15): the old PoB client's doors under /v1 in one scope behind the root's guards, the hour
// counters /status and /v1/status read, and the door routes wave 1 fills.
import { isAbsolute } from 'node:path';
import { createCharacterAllowance, createHourCounter } from '@exile-workbench/trade';
import { z } from 'zod';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { buildSiteDoorOf } from './build-doors.ts';
import { registerBuildSiteRoute } from './build-site/route.ts';
import { buildsDoorsOf, registerBuildsRoutes } from './builds/route.ts';
import { charactersDoorsOf, registerCharactersRoutes } from './characters/route.ts';
import { itemFiltersDoorOf, registerItemFiltersRoute } from './item-filters/route.ts';
import { ninjaDoorOf, registerNinjaRoute } from './ninja/route.ts';
import { createAgentArchive } from './archive.ts';
import { agentDoorsOf } from './doors-peer.ts';
import { registerAgentScope, type AgentRouteParts } from './plugin.ts';
import { priceDoorOf, registerPriceRoute, type PriceRouteDeps } from './price/route.ts';
import { ratesDoorOf, registerRatesRoute } from './rates/route.ts';
import { registerSearchRoute, searchDoorOf } from './search/route.ts';
import { agentStatusOf, registerStatusV1Route } from './status-v1.ts';

const HOUR_MS = 3_600_000;
// The instants one counter keeps: far above any hour the bank allows, a bound on memory only.
const COUNTER_MAX = 10_000;

/** Every door's parts over the module context; absent `storeFor` and `gameDataOf` read as PoE2 only (D-S25-4). */
const routePartsOf = (
  ctx: BaseContext,
  own: Pick<AgentRouteParts, 'searches' | 'fetches' | 'signal'>,
): AgentRouteParts => {
  const storeFor: AgentRouteParts['storeFor'] =
    ctx.storeFor ??
    ((game) =>
      game === 'poe2'
        ? { ok: true, value: ctx.store }
        : { ok: false, error: { code: 'store.unavailable', game } });
  const logger = {
    error: (fields: object, msg: string) => {
      ctx.logger.error(fields, msg);
    },
  };
  const archive = createAgentArchive({ storeFor, signal: own.signal, logger });
  return {
    ...own,
    peers: ctx.peers,
    leagueOf: (game) => ctx.leagueOf?.(game) ?? null,
    storeFor,
    archive: archive.append,
    clock: ctx.clock,
    sessionSecrets: async () => {
      const read = await ctx.trade.session?.source();
      return read?.ok === true ? [read.value] : [];
    },
    gameDataOf: (game) =>
      ctx.gameDataOf?.(game) ??
      (game === 'poe2' ? ctx.gameData : { ok: false, error: 'no PoE1 game data' }),
    view: ctx.daemon.view,
    logger,
  };
};

export const agentModule = defineModule({
  name: 'agent',
  // R1: after every door's peer module; each is read as an optional peer or its /status row, never required.
  dependsOn: ['trade', 'ninja', 'ninja-poe1', 'price', 'builds'],
  // R1: the module never fails the daemon's start.
  optional: true,
  // S35 R4, D-S35-2: PoB2's Settings.xml, an absolute path, no default (the old default named the user's machine).
  settings: z.strictObject({
    pob2Settings: z
      .string()
      .refine((path) => isAbsolute(path), 'pob2Settings must be an absolute path')
      // A UNC path would open SMB to another host with the user's credentials.
      .refine(
        (path) => !/^[\\/]{2}/u.test(path),
        'pob2Settings must be a local path, not a network share',
      )
      .nullable()
      .default(null),
  }),
  register: async (ctx) => {
    const counter = (): ReturnType<typeof createHourCounter> =>
      createHourCounter({ windowMs: HOUR_MS, max: COUNTER_MAX, now: ctx.clock.monoMs });
    const searches = counter();
    const fetches = counter();
    const stopping = new AbortController();
    const parts = routePartsOf(ctx, { searches, fetches, signal: stopping.signal });
    // S35 R7: the one character allowance of the daemon, both games' doors.
    const allowance = createCharacterAllowance(ctx.clock.monoMs);
    const characters = charactersDoorsOf(ctx, {
      allowance,
      pob2Settings: ctx.settings.pob2Settings,
      archive: parts.archive,
    });
    const builds = buildsDoorsOf(parts);
    const agentStatus = () =>
      agentStatusOf(
        { searches: searches.count, fetches: fetches.count },
        { agentCharacters: allowance },
      );
    const priceDeps: PriceRouteDeps = {
      monotonic: ctx.clock.monoMs,
      setTimer: ctx.clock.setTimer,
      nowMs: ctx.clock.nowMs,
      archive: parts.archive,
    };
    // S42 R2: each door once, so a route and the peer share one flight and one cache.
    const doors = {
      search: searchDoorOf(parts),
      price: priceDoorOf(parts, priceDeps),
      rates: ratesDoorOf(parts),
      ninja: ninjaDoorOf(parts),
      itemFilters: itemFiltersDoorOf(parts),
      character: characters.one,
      characters: characters.list,
      buildSite: buildSiteDoorOf(ctx, parts.archive),
      builds: builds.list,
    } as const;
    await registerAgentScope(ctx.routes, parts, (scoped) => {
      registerStatusV1Route(scoped.scope, {
        status: () => ctx.peers.statusNow?.(),
        league: () => ctx.leagueOf?.('poe1') ?? null,
        agent: agentStatus,
      });
      registerSearchRoute(scoped, doors.search);
      registerPriceRoute(scoped, priceDeps);
      registerRatesRoute(scoped, doors.rates);
      registerNinjaRoute(scoped, doors.ninja);
      registerItemFiltersRoute(scoped, doors.itemFilters);
      registerCharactersRoutes(scoped, characters);
      registerBuildsRoutes(scoped, builds);
      registerBuildSiteRoute(scoped, doors.buildSite);
    });
    return {
      provides: { agentStatus, agentDoors: agentDoorsOf(parts, doors) },
      stop: async () => {
        stopping.abort();
        return Promise.resolve();
      },
    };
  },
});
