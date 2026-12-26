// Test kit of the agent module's tests: the daemon's real server (the root guards) with the status and agent modules
// registered through the registry over stand-in peer modules. Test code only: nothing in the module imports it.
import { LeagueIdSchema, type Game, type LeagueId } from '@exile-workbench/contracts';
import { z } from 'zod';
import { pino } from 'pino';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import type {
  BaseContext,
  DaemonModule,
  DaemonView,
  ModuleRow,
  Peers,
} from '../../define-module.ts';
import { defineModule } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { MODULES, registerModules, type RegistryRow } from '../../modules.ts';
import { agentModule } from './index.ts';

/** A real module of the registry, by name: a module imports another module's types only (the boundary rule). */
const registered = (name: string): DaemonModule => {
  const found = MODULES.find((m) => m.name === name);
  if (found === undefined) {
    throw new Error(`no ${name} module in the registry`);
  }
  return found;
};

export const TOKEN = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const PORT = 17_861;
export const HOST = '127.0.0.1:17861';
export const POE1_LEAGUE = 'Mercenaries';

/** Every route the agent module serves. */
export const AGENT_ROUTES = [
  { method: 'GET', url: '/v1/status' },
  { method: 'POST', url: '/v1/agent/trade/search' },
  { method: 'POST', url: '/v1/agent/price/item' },
  { method: 'GET', url: '/v1/agent/rates' },
  { method: 'POST', url: '/v1/agent/ninja/prices' },
  { method: 'POST', url: '/v1/agent/item/filters' },
  { method: 'GET', url: '/v1/agent/character' },
  { method: 'GET', url: '/v1/agent/characters' },
  { method: 'GET', url: '/v1/agent/builds' },
  { method: 'GET', url: '/v1/agent/builds/summary' },
  { method: 'GET', url: '/v1/agent/build-site' },
] as const;

const stand = (name: string, provides: Partial<Peers> = {}): DaemonModule =>
  defineModule({
    name,
    dependsOn: [],
    optional: true,
    settings: z.strictObject({}),
    register: async () => Promise.resolve({ provides }),
  });

/** The registry's order around the agent module: its peer modules stand in, status and builds are real. */
const modulesWith = (
  agent: DaemonModule,
  stands: {
    readonly trade?: Partial<Peers>;
    readonly ninja?: Partial<Peers>;
    readonly peers?: Partial<Peers>;
  },
): readonly DaemonModule[] => [
  // A test's stand-in peers (the bank's acquire) ride on the first stand-in module.
  stand('presence', stands.peers),
  registered('status'),
  stand('trade', stands.trade),
  stand('ninja', stands.ninja),
  stand('ninja-poe1'),
  stand('price'),
  registered('builds'),
  agent,
];

export type Served = {
  readonly app: FastifyInstance;
  readonly rows: readonly RegistryRow[];
  readonly started: boolean;
  readonly call: (options: InjectOptions) => Promise<LightMyRequestResponse>;
};

type ServeOptions = {
  /** A module row forced to this state after the run (the price module off). */
  readonly states?: Readonly<Record<string, ModuleRow['state']>>;
  readonly agent?: DaemonModule;
  /** Modules left out of the run (`status`: no status builder). */
  readonly without?: readonly string[];
  /** Runs on the server before any module registers (a spy hook, a non-agent route). */
  readonly before?: (app: FastifyInstance) => void;
  /** Modules that take the place of the registry's one of the same name (a builds peer over a test store). */
  readonly replace?: readonly DaemonModule[];
  /** The configured leagues; default: PoE1's POE1_LEAGUE, no PoE2 league. */
  readonly leagueOf?: (game: Game) => LeagueId | null;
  /** Context members every module gets in place of the stand-ins (a door's peers, `storeFor`, `leagueOf`). */
  readonly context?: Partial<BaseContext>;
  /** What the stand-in trade module provides (`tradeFor`). */
  readonly trade?: Partial<Peers>;
  /** What the stand-in ninja module provides (`ninja`: the ninja module's view and the agent rates over it). */
  readonly ninja?: Partial<Peers>;
  /** The agent module's own context parts (its trade, peers, clock) and settings section. */
  readonly agentContext?: Partial<BaseContext>;
  readonly agentSettings?: unknown;
  /** Peers a stand-in module provides before the agent module registers (the bank's acquire and observe). */
  readonly peers?: Partial<Peers>;
};

/** The real server over the registry; `call` sends the loopback Host and the token unless the options name others. */
export const serveAgent = async (options: ServeOptions = {}): Promise<Served> => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  options.before?.(app);
  const modules = modulesWith(options.agent ?? agentModule, options)
    .map((m) => options.replace?.find((r) => r.name === m.name) ?? m)
    .filter((m) => !(options.without ?? []).includes(m.name));
  const rows: RegistryRow[] = modules.map((m) => ({
    name: m.name,
    state: 'starting',
    error: null,
  }));
  const view = (): DaemonView => ({
    version: '0.1.0',
    revision: 'test',
    port: PORT,
    uptimeMs: 0,
    ready: true,
    store: null,
    modules: rows.map((row) => ({ ...row, state: options.states?.[row.name] ?? row.state })),
  });
  const run = await registerModules({
    modules,
    rows,
    contextFor: (name) =>
      testModuleContext(name, {
        routes: app,
        daemon: { view, stop: () => undefined },
        leagueOf:
          options.leagueOf ??
          ((game) => (game === 'poe1' ? LeagueIdSchema.parse(POE1_LEAGUE) : null)),
        ...options.context,
        ...(name === 'agent' ? options.agentContext : {}),
      }),
    settingsFor: (name) => (name === 'agent' ? (options.agentSettings ?? {}) : {}),
    onStop: () => undefined,
  });
  await app.ready();
  const call = async (inject: InjectOptions): Promise<LightMyRequestResponse> =>
    app.inject({ ...inject, headers: { host: HOST, 'x-apt-token': TOKEN, ...inject.headers } });
  return { app, rows, started: run.ok, call };
};
