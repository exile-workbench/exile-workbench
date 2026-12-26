// The module registry (TS-MOD-12, S7 R7): every module folder, listed once, in registry order, and the register run over it. Stop runs in the reverse order.
import type { JobRegistry } from '@exile-workbench/workers';
import { createBus, type Bus } from './bus.ts';
import type { BaseContext, DaemonModule, GameView, ModuleRow, Peers } from './define-module.ts';
import { jobsContextOf } from './jobs-context.ts';
import { agentModule } from './modules/agent/index.ts';
import { backupModule } from './modules/backup/index.ts';
import { bankModule } from './modules/bank/index.ts';
import { buildsModule } from './modules/builds/index.ts';
import { charactersModule } from './modules/characters/index.ts';
import { gradingModule } from './modules/grading/index.ts';
import { jobsModule } from './modules/jobs/index.ts';
import { hubModule } from './modules/hub/index.ts';
import { lifecycleModule } from './modules/lifecycle/index.ts';
import { marketWatchModule } from './modules/market-watch/index.ts';
import { liquidityModule } from './modules/liquidity/index.ts';
import { ninjaModule } from './modules/ninja/index.ts';
import { ninjaPoe1Module } from './modules/ninja-poe1/index.ts';
import { pobModule } from './modules/pob/index.ts';
import { presenceModule } from './modules/presence/index.ts';
import { priceModule } from './modules/price/index.ts';
import { ratesFallbackModule } from './modules/rates-fallback/index.ts';
import { salesWatchModule } from './modules/sales-watch/index.ts';
import { scannerModule } from './modules/scanner/index.ts';
import { settingsModule } from './modules/settings/index.ts';
import { shopWatchModule } from './modules/shop-watch/index.ts';
import { stashModule } from './modules/stash/index.ts';
import { statusModule } from './modules/status/index.ts';
import { tradeModule } from './modules/trade/index.ts';
import { tradeProxyModule } from './modules/trade-proxy/index.ts';
import { visionModule } from './modules/vision/index.ts';
import { createScreenRegistry, type ScreenRegistry } from './screens-registry.ts';
import { startError, type StartStep } from './start/flags.ts';

export const MODULES: readonly DaemonModule[] = [
  presenceModule,
  statusModule,
  jobsModule,
  bankModule,
  tradeModule,
  ninjaModule,
  // S23 R25: after ninja and before price, whose PoE1 asks read its pass.
  ninjaPoe1Module,
  // S37: optional, after trade and ninja and before price, whose PoE2 asks read its peer.
  ratesFallbackModule,
  // S10 R14: after jobs, so its stop (awaiting the backup run's row) runs before the registry's.
  backupModule,
  // S18 R1: optional, after jobs, the grading-poe2 child job.
  gradingModule,
  tradeProxyModule,
  // S13: before price, whose dependsOn names it.
  liquidityModule,
  priceModule,
  // S39 R20: optional, after ninja and ninja-poe1, whose held passes price what it reads.
  visionModule,
  // S12a R2: after jobs and trade, the trade2 client's provider.
  shopWatchModule,
  // S12b R16: after shop-watch, the shop peer's provider.
  marketWatchModule,
  // S29 R1: optional, after jobs and trade, the scanner-poe1 job.
  scannerModule,
  // S12c R19: after shop-watch, the shopWatch peer's provider.
  salesWatchModule,
  // S35 R11, S34 R1: builds, then agent after every door's peer module, both optional; before settings, so stash stays the last before hub (D-S15d-X1).
  buildsModule,
  agentModule,
  // S40 R2: optional, needs no other module. Before settings, as the two above.
  pobModule,
  // S48 R35: optional, after jobs; it reads the pob module's characters at each call.
  charactersModule,
  // S16 R1: optional, the one writer of settings.json, before lifecycle.
  settingsModule,
  lifecycleModule,
  // S15d R5, S29 R6: the Wealth screens and the stash-watch-poe1 job, after lifecycle and before hub (D-S15d-X1).
  stashModule,
  // S14 R1: optional and last, its failure never blocks the start.
  hubModule,
] as const;

/** The registry's own row: the run changes its state, /status reads a copy. */
export type RegistryRow = { name: string; state: ModuleRow['state']; error: string | null };

export type ModuleRun = {
  readonly modules: readonly DaemonModule[];
  /** One row per module, in the same order, state `starting`. */
  readonly rows: readonly RegistryRow[];
  /** The context of one module, without the peers, the status, the jobs, the Hub screens and the bus the run adds. */
  readonly contextFor: (
    name: string,
  ) => Omit<BaseContext, 'peers' | 'status' | 'jobs' | 'hub' | 'bus'>;
  /** S14: the run's screen list and bus; absent = a fresh pair the run owns alone (tests). */
  readonly hub?: { readonly registry: ScreenRegistry; readonly bus: Bus };
  readonly settingsFor: (name: string) => unknown;
  /** Hands a module's stop to the close stack: it runs in reverse registry order. */
  readonly onStop: (name: string, stop: () => Promise<void>) => void;
  /**
   * S27, S48 D-S48-8: every module registered; the root binds the plugins' bank to the peers and runs the plugin step
   * over the run's job registry. Absent = nothing to bind.
   */
  readonly onRegistered?: (peers: Peers, registry: () => JobRegistry | null) => void;
};

const JOBS_MODULE = 'jobs';

const NO_GAME = { running: null, reportedAtMs: null } as const satisfies GameView;

/** The peers a module may provide or not: absent until their provider registered. */
type OptionalPeer = { [K in keyof Peers]-?: undefined extends Peers[K] ? K : never }[keyof Peers];

// A Record over every optional key: a new optional peer missing here fails to compile instead of reading undefined.
const OPTIONAL_PEER_SET = {
  bankAcquire: true,
  bankObserve: true,
  bankCredentialChanged: true,
  bankAccessRestored: true,
  bankEstimate: true,
  bankStatusOf: true,
  bankKeepSearch: true,
  tradeStatus: true,
  trade2: true,
  tradeFor: true,
  tradeRateHeaders: true,
  ninja: true,
  workers: true,
  shopWatch: true,
  liquidity: true,
  liquidityFor: true,
  salesWatch: true,
  shopWatchFor: true,
  salesWatchFor: true,
  scannerFor: true,
  ninjaPoe1: true,
  statusNow: true,
  agentStatus: true,
  agentCharacters: true,
  agentDoors: true,
  buildsFor: true,
  leagues: true,
  leagueEpochMs: true,
  leagueList: true,
  loadedBuild: true,
  loadedCharacters: true,
  followsPlayed: true,
  characters: true,
  uniquePrices: true,
  ratesFallback: true,
  agentPrice: true,
  pricing: true,
  agentCommands: true,
} as const satisfies Record<OptionalPeer, true>;

const isOptionalPeer = (key: string): key is OptionalPeer => Object.hasOwn(OPTIONAL_PEER_SET, key);

const OPTIONAL_PEERS = Object.keys(OPTIONAL_PEER_SET).filter(isOptionalPeer);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// S10 R3, D-S10P-6: a registry from any module but `jobs` would let it reach every module's jobs, so that register throws.
const acceptedRegistry = (
  module: string,
  registry: JobRegistry | undefined,
  held: JobRegistry | null,
): JobRegistry | null => {
  if (registry === undefined) {
    return held;
  }
  if (module !== JOBS_MODULE) {
    throw new Error(`${module} hands back a job registry, only the jobs module owns one`);
  }
  return registry;
};

// Every module's peers over what the modules provided so far.
const peersOver = (provided: Partial<Peers>): Peers => {
  const peers: Peers = {
    game: () => provided.game?.() ?? NO_GAME,
    // A count is never dropped: a call before the status module registered is a registry-order bug.
    recordViolation: (schema, violation, family) => {
      if (provided.recordViolation === undefined) {
        throw new Error(`contract violation of ${schema} before the status module registered`);
      }
      provided.recordViolation(schema, violation, family);
    },
    bankStatus: () => provided.bankStatus?.() ?? null,
  };
  // The optional peers are read through at each use, so a module started before their provider sees them too.
  for (const key of OPTIONAL_PEERS) {
    Object.defineProperty(peers, key, { enumerable: true, get: () => provided[key] });
  }
  return peers;
};

// A run with no hub pair given owns a fresh one (tests).
const ownHub = (): NonNullable<ModuleRun['hub']> => ({
  registry: createScreenRegistry(),
  bus: createBus({ nowMs: () => 0, log: { warn: () => undefined, info: () => undefined } }),
});

// R7: a throwing optional module is failed and the start goes on, a throwing required one fails it.
export const registerModules = async (run: ModuleRun): Promise<StartStep<undefined>> => {
  const provided: Partial<Peers> = {};
  const peers = peersOver(provided);
  // S10 D-S10P-6: the one job registry of the run, handed back by the `jobs` module only.
  const slot: { registry: JobRegistry | null } = { registry: null };
  const hub = run.hub ?? ownHub();
  const seen = new Set<string>();
  for (const [index, module] of run.modules.entries()) {
    const row = run.rows[index];
    const missing = module.dependsOn.find((name) => !seen.has(name));
    if (row === undefined || missing !== undefined) {
      return startError('module-start', `${module.name} needs ${String(missing)} before it`);
    }
    seen.add(module.name);
    const fail = (error: Error): void => {
      row.state = 'failed';
      row.error = error.message;
    };
    const off = (reason: string): void => {
      row.state = 'off';
      row.error = reason;
    };
    const base = run.contextFor(module.name);
    try {
      const jobs = jobsContextOf(module.name, () => slot.registry);
      const ctx: BaseContext = {
        ...base,
        status: { fail, off },
        peers,
        jobs,
        hub: hub.registry.contextFor(module.name),
        bus: hub.bus.contextFor(module.name),
      };
      const started = await module.start(ctx, run.settingsFor(module.name));
      // Its stop first: a module refused below still started, so the close stack still stops it.
      if (started.stop !== undefined) {
        run.onStop(module.name, started.stop);
      }
      slot.registry = acceptedRegistry(module.name, started.jobs, slot.registry);
      // A second provider of a peer would silently replace the first: refused, whatever `optional` says.
      const twice = Object.keys(started.provides ?? {}).find((key) => Object.hasOwn(provided, key));
      if (twice !== undefined) {
        row.state = 'failed';
        row.error = `provides ${twice}, already provided`;
        return startError('module-start', `${module.name} ${row.error}`);
      }
      Object.assign(provided, started.provides);
      row.state = row.state === 'starting' ? 'ready' : row.state;
    } catch (error) {
      row.state = 'failed';
      row.error = messageOf(error);
      if (!module.optional) {
        return startError('module-start', `${module.name}: ${row.error}`);
      }
      base.logger.warn({ err: error }, 'optional module failed to register');
    }
  }
  // S14 R8: the root closes the screen list after the plugin step (S48 D-S48-8).
  run.onRegistered?.(peers, () => slot.registry);
  return { ok: true, value: undefined };
};
