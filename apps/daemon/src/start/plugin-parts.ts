// The plugins in the composed daemon (S48 R4, R10, S27 R6): the load step with its transports' stop on the close stack and the late bank binding.
import { join } from 'node:path';
import { SESSION_FILE, type Dpapi, type TradeTransport } from '@exile-workbench/trade';
import type { Clock } from '../adapters/clock.ts';
import { createFsAdapter } from '../adapters/fs.ts';
import type { Peers } from '../define-module.ts';
import { accountOf } from '../modules/trade/index.ts';
import { attempt } from './attempt.ts';
import type { Closer } from './close-stack.ts';
import {
  loadPlugins,
  type EnabledPlugins,
  type FoundPlugin,
  type LoadedPlugins,
  type PluginsDeps,
} from './plugins.ts';
import { pluginStopBoundMs, stopPluginTransports } from './plugin-rows.ts';
import { firstOwnAccount, hasOwnTransport, ownAccountsOf, sessionPartOf } from './trade.ts';

const UNREADABLE = { ok: false, error: 'unreadable' } as const;

export type PluginPartsDeps = {
  readonly dataDir: string;
  readonly clock: Clock;
  readonly log: PluginsDeps['log'];
  /** The `trade` section as the settings step left it. */
  readonly section: unknown;
  readonly version: string;
  readonly dpapi: () => Dpapi;
  readonly ownTransport: PluginsDeps['ownTransport'];
  readonly importModule: PluginsDeps['importModule'];
  readonly onImport: PluginsDeps['onImport'];
  readonly onStop: (closer: Closer) => void;
};

/**
 * The own store of R27 opened at a module's first compare: no list file opens nothing (R7). S27 R3: only an absent file
 * reads `missing`; a store that cannot be opened or a file that does not decrypt is `unreadable`.
 */
export const ownSessionOf = (
  deps: Pick<PluginPartsDeps, 'dataDir' | 'dpapi'>,
): PluginsDeps['ownSession'] => {
  const held: { store: ReturnType<typeof sessionPartOf>['store'] } = { store: null };
  return async () => {
    // A DPAPI that does not load is tried again at the next compare.
    held.store ??= sessionPartOf(deps.dataDir, deps.dpapi).store;
    const { store } = held;
    if (store === null) {
      return UNREADABLE;
    }
    const read = await store.source();
    if (read.ok) {
      return read;
    }
    const file = await attempt('kind', async () =>
      createFsAdapter().kind(join(deps.dataDir, SESSION_FILE)),
    );
    return file.ok && file.value === 'absent' ? read : UNREADABLE;
  };
};

/** Loads the enabled plugins and hands their transports' stop to the close stack (S27 R6). */
export const startPlugins = async (
  deps: PluginPartsDeps,
  found: readonly FoundPlugin[],
  enabled: EnabledPlugins,
): Promise<LoadedPlugins> => {
  const { clock, log } = deps;
  const ownAccount = firstOwnAccount(ownAccountsOf(deps.section));
  const loaded = await loadPlugins(
    {
      dataDir: deps.dataDir,
      clock,
      log,
      dpapi: deps.dpapi,
      version: deps.version,
      ownSession: ownSessionOf(deps),
      ownTransport: deps.ownTransport,
      ownAccount: () => ownAccount,
      accountOfPage: accountOf,
      importModule: deps.importModule,
      onImport: deps.onImport,
      canJoin: () => hasOwnTransport(deps),
    },
    found,
    enabled,
  );
  if (loaded.ready.length > 0) {
    deps.onStop({
      what: 'plugin transports',
      boundMs: pluginStopBoundMs(loaded.ready.length),
      close: async () => stopPluginTransports(loaded, { clock, log }),
    });
  }
  return loaded;
};

/** D-S27P-6: the hosts' bank reads and exit probe, bound once every module registered. */
export const attachPlugins = (
  loaded: Pick<LoadedPlugins, 'attach'>,
  transports: readonly TradeTransport[],
  peers: Peers,
): void => {
  const { bankAcquire, bankObserve, bankEstimate, bankStatusOf, bankCredentialChanged } = peers;
  if (bankAcquire && bankObserve && bankEstimate && bankStatusOf) {
    loaded.attach({
      acquire: bankAcquire,
      observe: bankObserve,
      estimate: bankEstimate,
      statusOf: bankStatusOf,
      transportOf: (id) => transports.find((t) => t.identity.id === id) ?? null,
      reopen: (held) => {
        for (const id of transports.map((t) => t.identity.id).filter(held)) {
          bankCredentialChanged?.(id);
        }
      },
    });
  }
};
