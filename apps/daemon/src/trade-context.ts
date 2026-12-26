// The trade context the composition root hands every module: the transports of the home identity and the plugins, poe.ninja's, the CDN's and the build sites'.
import { createFamilyTable, type OAuthCall, type TradeTransport } from '@exile-workbench/trade';
import type { BuildSiteTransportOf, TradeContext } from './define-module.ts';

/** What the root builds the context from: the transports and the poe.ninja one (null = none built). */
export type TradeInputs = {
  readonly transports: readonly TradeTransport[];
  readonly ninja: TradeTransport | null;
  /** S37 R2: the transport to GGG's CDN, null or absent = none built. */
  readonly cdn?: TradeTransport | null;
  /** S27 R8: each ready local module's transports. Absent = none. */
  readonly local?: readonly LocalGroup[];
  /** S35 R3: the OAuth transport of one call (home's identity), null or absent when no own transport was built. */
  readonly oauth?: ((call: OAuthCall) => TradeTransport) | null;
  /** S43 R22: the transport of one link to a build site, null or absent = none built. */
  readonly buildSite?: BuildSiteTransportOf | null;
};

type LocalGroup = {
  readonly module: string;
  readonly transports: readonly TradeTransport[];
};

export const createTradeContext = (
  trade: TradeInputs,
): Omit<TradeContext, 'session' | 'ownError'> & Required<Pick<TradeContext, 'local'>> => {
  const groups = trade.local ?? [];
  const modules = new Map(
    groups.flatMap(({ module, transports }) =>
      transports.map(({ identity }) => [identity.id, module] as const),
    ),
  );
  return {
    // S27 R8: the default identity's transport stays first.
    transports: [...trade.transports, ...groups.flatMap(({ transports }) => transports)],
    // S8 R3: never in `transports` (`transports[0]` is the bank's default identity).
    ninja: trade.ninja,
    cdn: trade.cdn ?? null,
    oauth: trade.oauth ?? null,
    buildSite: trade.buildSite ?? null,
    families: createFamilyTable(),
    // The root adds the loaded modules' rows and chooser (S27 Task 12).
    local: { rows: () => [], moduleOf: (id) => modules.get(id) ?? null, chooser: null },
  };
};
