// buildStatus (S1 R18, R19): the strict Status from synchronous in-memory reads, a throwing part shown as its empty value with its owner module failed.
import type {
  BankStatus,
  Result,
  Status,
  StoreHealth,
  WorkerStatus,
} from '@exile-workbench/contracts';
import type { ModuleRow } from '../../define-module.ts';

/** What the daemon reports of itself: the members of Status no module part owns. */
type DaemonSelf = {
  readonly version: string;
  readonly revision: string;
  readonly uptimeMs: number;
  readonly ready: boolean;
};

/** Every read is synchronous and in memory: none may touch the disk or the store (R18). */
export type StatusSources = {
  readonly daemon: () => DaemonSelf;
  readonly config: () => Status['config'];
  readonly session: () => boolean;
  /** PROPOSED 11.12.2026: true = a stored cookie the site refused; undefined (or absent) = the member left out. */
  readonly sessionRefused?: () => Status['sessionRefused'];
  readonly store: () => StoreHealth | null;
  /** S25 R11: the PoE1 store's health, null when its open failed; undefined (or absent) = a PoE2-only daemon, the member left out. */
  readonly storePoe1?: () => StoreHealth | null | undefined;

  /** S48 R11: the plugins' counts; absent (or undefined) = the member left out. */
  readonly plugins?: () => Status['plugins'];
  readonly bank: () => BankStatus | null;
  readonly modules: () => readonly ModuleRow[];
  readonly workers: () => readonly WorkerStatus[];
  /** S8 spec Q9. Absent reads null, as with no ninja module. */
  readonly ninja?: () => Status['ninja'];
  /** S13 R40: the drain's memory. Absent reads null, as with no liquidity module. */
  readonly liquidity?: () => Status['liquidity'];
  /** S30 R1: PoE1's drain, null with none; undefined (or absent) = no liquidity module, the member left out. */
  readonly liquidityPoe1?: () => Status['liquidityPoe1'];
  /** S16 R37: both games' league watches; undefined (or absent) = no settings module, the member left out. */
  readonly leagues?: () => Status['leagues'];
  readonly game: () => Status['game'];
  readonly violations: () => Status['contracts']['violations'];
  /** S34 R10: the agent doors' counters; undefined (or absent) = no agent module, the member left out. */
  readonly agent?: () => Status['agent'];
};

// The module whose row a throwing source fails (R18). The daemon's own reads belong to the status module.
const OWNER = {
  daemon: 'status',
  config: 'status',
  session: 'trade',
  sessionRefused: 'trade',
  store: 'store',
  storePoe1: 'store',
  plugins: 'status',
  bank: 'bank',
  modules: 'status',
  workers: 'workers',
  ninja: 'ninja',
  liquidity: 'liquidity',
  liquidityPoe1: 'liquidity',
  leagues: 'settings',
  game: 'presence',
  violations: 'status',
  agent: 'agent',
} as const satisfies Readonly<Record<keyof StatusSources, string>>;

const NO_SELF = {
  version: '',
  revision: '',
  uptimeMs: 0,
  ready: false,
} as const satisfies DaemonSelf;
const NO_CONFIG = { port: 0, poe2League: '', accountName: '' } as const satisfies Status['config'];
const NO_GAME = { running: null, reportedAtMs: null } as const satisfies Status['game'];

const noNinja = (): Status['ninja'] => null;
const notRefused = (): undefined => undefined;
/** PROPOSED 11.12.2026: the member only when true, so every Status without a refused cookie stays as it was. */
const refusedPart = (refused: Status['sessionRefused']): Pick<Status, 'sessionRefused'> =>
  refused === undefined ? {} : { sessionRefused: refused };
const noStorePoe1 = (): undefined => undefined;
const noPlugins = (): undefined => undefined;
const NO_PLUGINS = {
  ready: 0,
  failed: 0,
  off: 0,
  identities: 0,
} as const satisfies Status['plugins'];
const noLiquidity = (): Status['liquidity'] => null;
const noLiquidityPoe1 = (): undefined => undefined;
const noAgent = (): undefined => undefined;
const noLeagues = (): undefined => undefined;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const refused = (error: unknown): Result<never, string> => ({ ok: false, error: messageOf(error) });

const attempt = <T>(read: () => T): Result<T, string> => {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return refused(error);
  }
};

// Failed rows replace the module's row, a module with no row gets one added, in failure order.
const failRows = (
  rows: readonly ModuleRow[],
  failures: ReadonlyMap<string, string>,
): Status['modules'] => {
  const shown = rows.map((row): Status['modules'][number] => {
    const error = failures.get(row.name);
    return error === undefined ? { ...row } : { name: row.name, state: 'failed', error };
  });
  const named = new Set(rows.map((row) => row.name));
  for (const [name, error] of failures) {
    if (!named.has(name)) {
      shown.push({ name, state: 'failed', error });
    }
  }
  return shown;
};

// S48 R11: the daemon always sends the counts; a view without them leaves them out.
const countParts = (plugins: Status['plugins']): Pick<Status, 'plugins'> =>
  plugins === undefined ? {} : { plugins };

/** Builds the answer of GET /status; never throws, whatever a source does. */
export const buildStatus = (sources: StatusSources): Status => {
  const failures = new Map<string, string>();
  // One read: its value, or the fallback with the module's row failed when it throws.
  const read = <T>(key: keyof StatusSources, source: () => T, fallback: T): T => {
    const result = attempt(source);
    if (result.ok) {
      return result.value;
    }
    const owner = OWNER[key];
    const earlier = failures.get(owner);
    failures.set(owner, earlier === undefined ? result.error : `${earlier}, ${result.error}`);
    return fallback;
  };
  const self = read('daemon', sources.daemon, NO_SELF);
  const config = read('config', sources.config, NO_CONFIG);
  const session = read('session', sources.session, false);
  const sessionRefused = read('sessionRefused', sources.sessionRefused ?? notRefused, undefined);
  const store = read('store', sources.store, null);
  const storePoe1 = read('storePoe1', sources.storePoe1 ?? noStorePoe1, null);
  const counts = countParts(read('plugins', sources.plugins ?? noPlugins, NO_PLUGINS));
  const workers = read('workers', sources.workers, []);
  const ninja = read('ninja', sources.ninja ?? noNinja, null);
  const liquidity = read('liquidity', sources.liquidity ?? noLiquidity, null);
  const liquidityPoe1 = read('liquidityPoe1', sources.liquidityPoe1 ?? noLiquidityPoe1, null);
  const budget = read('bank', sources.bank, null);
  const leagues = read('leagues', sources.leagues ?? noLeagues, undefined);
  const game = read('game', sources.game, NO_GAME);
  const violations = read('violations', sources.violations, {});
  // A throwing agent read leaves the member out and fails the agent row.
  const agent = read('agent', sources.agent ?? noAgent, undefined);
  const rows = read('modules', sources.modules, []);
  return {
    ok: true,
    version: self.version,
    revision: self.revision,
    protocol: 1,
    uptimeMs: self.uptimeMs,
    ready: self.ready,
    config,
    session,
    ...refusedPart(sessionRefused),
    store,
    // S25 R11: the daemon always sends it (null when the PoE1 store did not open, or its read threw).
    ...(storePoe1 === undefined ? {} : { storePoe1 }),
    ...counts,
    modules: failRows(rows, failures),
    workers,
    ninja,
    liquidity,
    // S30 R1: sent while the liquidity module runs (null with no PoE1 drain, or its read threw).
    ...(liquidityPoe1 === undefined ? {} : { liquidityPoe1 }),
    budget,
    paused: null,
    game,
    contracts: { violations },
    // S34 R10: sent while the agent module runs.
    ...(agent === undefined ? {} : { agent }),
    // S16 R37: sent while the settings module runs.
    ...(leagues === undefined ? {} : { leagues }),
  };
};
