// The plugin context: plugin-api's PluginContext over a module's parts, routes held to the plugin's prefix and schemas, every handler, job tick and bus listener logged with the plugin's name, public writes counted, and the switch-off.
import type { FastifyBaseLogger, FastifyInstance, RouteOptions } from 'fastify';
import { isCommandName } from '@exile-workbench/contracts/pob';
import { PrioritySchema } from '@exile-workbench/contracts';
import type {
  PluginAcquireOptions,
  PluginBuild,
  PluginCharacter,
  PluginCommand,
  PluginJobs,
  PluginLeagues,
  PluginObserved,
  PluginPublicStore,
  PluginUniquePrices,
} from '@exile-workbench/plugin-api';
import type { AddedCommand, CommandRegistry } from '@exile-workbench/pob';
import { z } from 'zod';
import type { PluginStore } from '@exile-workbench/store';
import {
  OWN_ID,
  STOPPED_GRANT,
  type BankRequest,
  type CheckedBank,
  type FamilyTable,
  type LocalModuleHost,
  type WindowSpec,
} from '@exile-workbench/trade';
import type { Game, Result } from '@exile-workbench/contracts';
import type { Clock } from '../adapters/clock.ts';
import type { BusContext } from '../bus.ts';
import type { BaseContext } from '../define-module.ts';
import { isZodSchema, type PluginBaseContext } from '../define-plugin.ts';
import { buildSiteOf, type LinkDoor } from './plugin-context-build-site.ts';
import { gameReadsOf } from './plugin-context-build.ts';
import { guardOf, type At, type Guard } from './plugin-context-guard.ts';
import { jobsOf } from './plugin-context-jobs.ts';
import { addPlayerRead, type Players } from './plugin-context-player.ts';

/** What a plugin reaches of the bank. */
export type PluginBank = Pick<CheckedBank, 'acquire' | 'observe' | 'accessRestored'>;

export type PluginContextParts = {
  readonly name: string;
  readonly app: Pick<FastifyInstance, 'route'>;
  readonly logger: FastifyBaseLogger;
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs' | 'sleep'>;
  readonly status: BaseContext['status'];
  readonly jobs: PluginJobs;
  readonly bus: BusContext;
  readonly store: PluginPublicStore;
  readonly pluginStore: PluginStore;
  readonly host: LocalModuleHost;
  /** The bank's family table, null with no trade context. */
  readonly families: FamilyTable | null;
  /** The pob module's command list, null with no pob module. */
  readonly commands: () => CommandRegistry | null;
  /** Null until the bank module registered. */
  readonly bank: () => PluginBank | null;
  /** Whether an identity is one this plugin's `transports` handed. */
  readonly holds: (identity: string) => boolean;
  /** The settings module's held list of a game, null with no settings module. */
  readonly leagues: (game: Game) => PluginLeagues | null;
  /** The pob module's loaded build of a game, null with no pob module. */
  readonly build: (game: Game) => PluginBuild | null;
  /** The characters module's list of a game, empty with no such module. */
  readonly characters: (game: Game) => readonly PluginCharacter[];
  /** The agent module's link door, null with no such module. */
  readonly buildSite: () => LinkDoor | null;
  /** The pob module's place for a store of met players, null with no such module. */
  readonly players: () => Players | null;
  /** The ninja module's stored prices of uniques, `off` with no such module. */
  readonly uniquePrices: (game: Game, names: readonly string[]) => PluginUniquePrices;
};

export type IssuedContext = {
  readonly ctx: PluginBaseContext;
  /** The register window closed: routes refuse from now on. */
  readonly endWindow: () => void;
  /** A register past its bound; every member refuses. */
  readonly switchOff: () => void;
  /** The public store writes so far. */
  readonly writes: () => number;
};

const SCHEMA_PARTS = ['params', 'querystring', 'response'] as const;

/** The route's url under the plugin's prefix, and zod schemas for params, query, body and every answer. */
const routeProblem = (name: string, options: RouteOptions): string | null => {
  const prefixes = [`/v1/plugins/${name}/`, `/hub/data/plugin-${name}/`];
  if (!prefixes.some((prefix) => options.url.startsWith(prefix))) {
    return `route ${options.url} outside /v1/plugins/${name}/`;
  }
  const schema = new Map<string, unknown>(Object.entries(options.schema ?? {}));
  const methods = [options.method].flat();
  const parts = methods.every((m) => m === 'GET' || m === 'HEAD')
    ? SCHEMA_PARTS
    : [...SCHEMA_PARTS, 'body'];
  const missing = parts.find((part) => schema.get(part) === undefined);
  if (missing !== undefined) {
    return `route ${options.url} without a ${missing} schema`;
  }
  const answers = schema.get('response');
  const answerSchemas =
    typeof answers === 'object' && answers !== null ? Object.values(answers) : [];
  const zodOnly = parts.filter((p) => p !== 'response').every((p) => isZodSchema(schema.get(p)));
  return answerSchemas.length > 0 && answerSchemas.every(isZodSchema) && zodOnly
    ? null
    : `route ${options.url} with a schema that is not zod`;
};

// A route inside the window, under the prefix, with zod schemas; its throw logged with the plugin's name.
const routeOf =
  (parts: PluginContextParts, guard: Guard, at: At) =>
  (options: RouteOptions): void => {
    if (!guard.state.on || !guard.state.window) {
      guard.refuse();
      return;
    }
    const problem = routeProblem(parts.name, options);
    if (problem !== null) {
      throw new Error(problem);
    }
    const handler = options.handler;
    parts.app.route({
      ...options,
      handler: async function (request, reply) {
        try {
          return await handler.call(this, request, reply);
        } catch (error) {
          parts.logger.error({ ...at, err: error }, 'plugin.route-failed');
          throw error;
        }
      },
    });
  };

const busOf = (parts: PluginContextParts, guard: Guard, at: At): PluginBaseContext['bus'] => ({
  publish: guard.live(parts.bus.publish),
  telemetry: guard.live(parts.bus.telemetry),
  subscribe: guard.live((onFrame) =>
    parts.bus.subscribe((frame) => {
      try {
        onFrame(frame);
      } catch (error) {
        parts.logger.warn({ ...at, err: error }, 'plugin.bus-listener-failed');
      }
    }),
  ),
});

// A plugin is plain JS: its options are read as unknown, strict, so no member it was not given reaches the bank.
const CALL_OPTIONS = z.strictObject({
  identity: z.string().exactOptional(),
  priority: z.unknown().exactOptional(),
});

// A plugin asks at background only, so the user's background switch and ceiling hold it like any job.
const identityOf = (raw: unknown): Result<string, string> => {
  const parsed = CALL_OPTIONS.safeParse(raw ?? {});
  if (!parsed.success) {
    return { ok: false, error: 'options refused' };
  }
  const { identity, priority } = parsed.data;
  const known = PrioritySchema.safeParse(priority ?? 'background');
  return known.success && known.data === 'background'
    ? { ok: true, value: identity ?? OWN_ID }
    : { ok: false, error: `priority ${String(priority)} refused: background only` };
};

// The bank request of a plugin call, or the rule it breaks; only own declared families and identities.
const bankCallOf = (
  parts: PluginContextParts,
  { guard, declared }: { readonly guard: Guard; readonly declared: ReadonlySet<string> },
  call: { readonly family: string; readonly options: unknown },
): Result<BankRequest, string> => {
  const refused = (error: string): Result<BankRequest, string> => ({ ok: false, error });
  // The switch-off is refused before this (CONTEXT_CLOSED); a failed plugin keeps its context but sends nothing.
  if (guard.state.failed) {
    return refused('the plugin failed or is off');
  }
  const chosen = identityOf(call.options);
  if (!chosen.ok) {
    return chosen;
  }
  const identity = chosen.value;
  if (parts.families === null) {
    return refused('no bank family table');
  }
  if (!declared.has(call.family)) {
    return refused(`family ${call.family} not declared by this plugin`);
  }
  if (identity !== OWN_ID && !parts.holds(identity)) {
    return refused(`identity ${identity} not held by this plugin`);
  }
  return {
    ok: true,
    value: {
      identity,
      family: `plugin.${parts.name}.${call.family}`,
      priority: 'background',
      origin: `plugin.${parts.name}`,
    },
  };
};

// `plugin.<plugin>.<name>` declared in the bank's table inside the register window; a refusal fails the plugin.
const tradeOf = (parts: PluginContextParts, guard: Guard): PluginBaseContext['trade'] => {
  const declared = new Set<string>();
  const ruleOf = (name: string, window: WindowSpec): string | null => {
    if (!guard.state.window) {
      return 'after the register window';
    }
    if (parts.families === null) {
      return 'no bank';
    }
    const rule = parts.families.declare(`plugin.${parts.name}.${name}`, window);
    if (rule === null) {
      declared.add(name);
    }
    return rule;
  };
  const held = { guard, declared };
  return {
    family: guard.live(({ name, window }) => {
      const rule = ruleOf(name, window);
      if (rule !== null) {
        const error = new Error(`trade family: ${rule}`);
        parts.status.fail(error);
        throw error;
      }
    }),
    // An async member always rejects, the switch-off included: never a throw beside a promise.
    acquire: async (family: string, signal: AbortSignal, options?: PluginAcquireOptions) => {
      if (!guard.state.on) {
        throw guard.refuse();
      }
      const request = bankCallOf(parts, held, { family, options });
      if (!request.ok) {
        throw new Error(`trade acquire: ${request.error}`);
      }
      const bank = parts.bank();
      // Switch-off and fail abort `ending`, so a grant still queued in the bank is withdrawn.
      const withdrawn = AbortSignal.any([signal, guard.ending.signal]);
      return bank === null ? STOPPED_GRANT : bank.acquire(request.value, withdrawn);
    },
    observe: guard.live(({ family, status, headers, ...options }: PluginObserved) => {
      const request = bankCallOf(parts, held, { family, options });
      if (!request.ok) {
        throw new Error(`trade observe: ${request.error}`);
      }
      parts.bank()?.observe({ ...request.value, spender: 'own', status, headers });
    }),
    accessRestored: guard.live((family: string, options?: PluginAcquireOptions) => {
      const request = bankCallOf(parts, held, { family, options });
      if (!request.ok) {
        throw new Error(`trade accessRestored: ${request.error}`);
      }
      const { identity, family: named, origin } = request.value;
      parts.bank()?.accessRestored({ identity, family: named, origin });
    }),
  };
};

// The plugin's input checks the arguments; its throw is logged with the plugin's name and answered as the fault.
const addedCommand = <I>(
  parts: PluginContextParts,
  guard: Guard,
  named: { readonly name: string; readonly declared: PluginCommand<I> },
): AddedCommand => {
  const { name, declared } = named;
  return {
    listed: {
      name,
      purpose: declared.purpose ?? `A command of the ${parts.name} plugin.`,
      args: { ...z.toJSONSchema(declared.input, { io: 'input' }) },
    },
    run: async (args, signal) => {
      if (!guard.state.on || guard.state.failed) {
        const message = `The ${parts.name} plugin failed or is switched off: \`${name}\` did nothing.`;
        return { ok: false, code: 'off', message };
      }
      const parsed = declared.input.safeParse(args);
      if (!parsed.success) {
        const message = `The arguments of \`${name}\` do not fit, nothing was done.`;
        return { ok: false, code: 'bad-arguments', message };
      }
      try {
        const { text, data } = await declared.run(parsed.data, signal);
        return { ok: true, text, data };
      } catch (error) {
        parts.logger.warn(
          { plugin: parts.name, command: name, err: error },
          'plugin.command-failed',
        );
        throw error;
      }
    },
  };
};

// `<plugin>_<name>` added to the pob module's list inside the register window; a name the contract refuses, a clash or a late call fails the plugin.
const agentOf = (parts: PluginContextParts, guard: Guard, at: At): PluginBaseContext['agent'] => {
  const refuse = (rule: string): never => {
    const error = new Error(`agent ${rule}`);
    parts.status.fail(error);
    throw error;
  };
  const ruleOf = <I>(declared: PluginCommand<I>): string | null => {
    const registry = parts.commands();
    if (!guard.state.window) {
      return 'after the register window';
    }
    if (registry === null) {
      return 'no command list';
    }
    if (!isZodSchema(declared.input)) {
      return 'input is not zod 4';
    }
    const name = `${parts.name}_${declared.name}`;
    if (!isCommandName(name)) {
      return 'name not a command name';
    }
    return registry.add(addedCommand(parts, guard, { name, declared }));
  };
  return {
    command: guard.live(<I>(declared: PluginCommand<I>) => {
      const rule = ruleOf(declared);
      if (rule !== null) {
        refuse(`command: ${rule}`);
      }
    }),
    player: guard.live((read) => {
      const rule = addPlayerRead(parts, { guard, at }, read);
      if (rule !== null) {
        refuse(`player: ${rule}`);
      }
    }),
  };
};

// Each public write counted and logged with the member and table.
const storesOf = (
  parts: PluginContextParts,
  guard: Guard,
  wrote: (member: string, table: string) => void,
): Pick<PluginBaseContext, 'store' | 'pluginStore'> => ({
  store: {
    meta: {
      get: guard.live(parts.store.meta.get),
      put: guard.live((key: string, value: string) => {
        parts.store.meta.put(key, value);
        wrote('meta.put', 'meta');
      }),
    },
    archive: {
      append: guard.live(async (record, signal) => {
        const appended = await parts.store.archive.append(record, signal);
        wrote('archive.append', 'trade');
        return appended;
      }),
    },
  },
  pluginStore: {
    run: guard.live(parts.pluginStore.run),
    get: guard.live(parts.pluginStore.get),
    all: guard.live(parts.pluginStore.all),
    transaction: <T>(fn: () => T): T => {
      if (!guard.state.on) {
        throw guard.refuse();
      }
      return parts.pluginStore.transaction(fn);
    },
  },
});

/** Builds one plugin's context; nothing of the daemon reaches the plugin but through it. */
export const issuePluginContext = (given: PluginContextParts): IssuedContext => {
  const { name, logger } = given;
  const at = { plugin: name };
  const guard = guardOf(logger, at);
  // A plugin failed by the daemon or by itself keeps its routes but its commands answer off.
  const parts: PluginContextParts = {
    ...given,
    status: {
      fail: (error) => {
        guard.state.failed = true;
        guard.ending.abort();
        given.status.fail(error);
      },
      off: (reason) => {
        guard.state.failed = true;
        guard.ending.abort();
        given.status.off(reason);
      },
    },
  };
  const count = { writes: 0 };
  const wrote = (member: string, table: string): void => {
    count.writes += 1;
    logger.debug({ ...at, member, table }, 'plugin.store-write');
  };
  const { jobs, warnIdle } = jobsOf(parts, guard, at);
  const ctx: PluginBaseContext = {
    name,
    routes: { route: routeOf(parts, guard, at) },
    logger: logger.child(at),
    clock: {
      nowMs: guard.live(parts.clock.nowMs),
      monoMs: guard.live(parts.clock.monoMs),
      sleep: guard.live(parts.clock.sleep),
    },
    status: parts.status,
    jobs,
    bus: busOf(parts, guard, at),
    trade: tradeOf(parts, guard),
    agent: agentOf(parts, guard, at),
    ...storesOf(parts, guard, wrote),
    host: parts.host,
    leagues: guard.live(parts.leagues),
    ...gameReadsOf(parts, guard, at),
    buildSite: buildSiteOf(parts, guard, at),
  };
  return {
    ctx,
    endWindow: () => {
      guard.state.window = false;
      warnIdle();
    },
    switchOff: () => {
      guard.state.on = false;
      guard.ending.abort();
    },
    writes: () => count.writes,
  };
};
