// Test kit of the pob module (S40): a Pob of three commands with no engine behind it, the module behind the daemon's guards, its clock by hand and its log kept. Test code only.
import { fakeClock, loopbackFetch } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, parseJsonText } from '@exile-workbench/contracts';
import type { PobCommand, PobRunAnswer } from '@exile-workbench/contracts/pob';
import { POB_COMMANDS, type Pob, type PobVersions } from '@exile-workbench/pob';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { z } from 'zod';
import { nextMacrotask } from '../../adapters/clock.ts';
import { defineModule, type Peers } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { pobDefinition } from './index.ts';
import type { WaystoneBench } from './waystone.ts';

export const NOW = 1_800_000_000_000;
const PORT = 17_865;
export const TOKEN = 'e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5';

const KIT = [
  {
    name: 'load',
    purpose: 'Loads a build from a file.',
    args: z.strictObject({
      file: z.string().max(300).meta({ format: 'path', description: 'an absolute path' }),
    }),
  },
  {
    name: 'check-config',
    purpose: 'Measures every assumption of a build.',
    args: z.strictObject({ build_id: z.string().max(13) }),
  },
  { name: 'break', purpose: 'Throws.', args: z.strictObject({}) },
] as const;

/** The three commands of the kit as Task 8's list has them: one that answers, one that waits for the test, one that breaks. */
export const commands = (): readonly PobCommand[] =>
  KIT.map(({ name, purpose, args }) => ({
    name,
    purpose,
    args: { ...z.toJSONSchema(args, { io: 'input' }) },
  }));

const versions = (game: 'poe1' | 'poe2', commit: string): PobVersions => ({
  game,
  pobVersion: '2.0.0',
  commit: commit.repeat(40),
  targetVersion: '3_0',
  treeVersions: ['3_25'],
});

const VERSIONS = { poe1: versions('poe1', 'a'), poe2: versions('poe2', 'b') } as const;

type Held = { readonly signal: AbortSignal; readonly answer: (answer: PobRunAnswer) => void };

const enginesOf = (
  alive: number,
  atMonoMs: number | null,
): ReturnType<Pob['state']>['engines'] => ({
  alive: { poe1: 0, poe2: alive },
  lastDeath:
    atMonoMs === null ? null : { atMonoMs, game: 'poe2', reason: 'the process ended by itself' },
});

/** What the folder holds: known once `load` read it. */
const FOLDER = {
  held: 2,
  broken: [{ file: 'b0123456789ab.json', reason: 'it is not UTF-8' }],
  brokenItems: [{ file: 'i0123456789ab.txt', reason: 'it holds another text than its name says' }],
} as const;

/** The lines and the saves of S43. */
const KEPT = {
  ...{ lines: 3, records: 1, copies: { files: 1, bytes: 2048 } },
  broken: [String.raw`lines\l0123456789ab.json`],
} as const;

/** `check-config` waits in `held` until the test answers it or its caller leaves. */
const fakePob = () => {
  const held: Held[] = [];
  const seen: { stopped: number; state: ReturnType<Pob['state']>; readonly refreshed: string[] } = {
    refreshed: [],
    stopped: 0,
    state: { engines: enginesOf(0, null), runs: [], builds: null, kept: null },
  };
  const run: Pob['run'] = async (command, args, signal) => {
    const known = KIT.find(({ name }) => name === command);
    if (known === undefined) {
      return { ok: false, code: 'unknown-command', message: `There is no command ${command}.` };
    }
    if (known.name === 'break') {
      throw new Error('a bug in C:\\secret\\build.xml');
    }
    const parsed = known.args.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        code: 'bad-arguments',
        message: `The arguments of ${command} are wrong.`,
        hint: Object.keys(known.args.shape).join(', '),
      };
    }
    if (known.name === 'load') {
      seen.state = { ...seen.state, builds: FOLDER, kept: KEPT };
      return { ok: true, text: `Loaded ${JSON.stringify(parsed.data)}`, data: { id: 'b1' } };
    }
    return new Promise((resolve, reject) => {
      held.push({ signal, answer: resolve });
      signal.addEventListener('abort', () => {
        reject(new Error('the caller left'));
      });
    });
  };
  const pob: Pob = {
    commands,
    run,
    refreshCharacter: async ({ name }) => {
      seen.refreshed.push(name);
      const dropOlder = async (): Promise<void> => Promise.resolve();
      return Promise.resolve({ ok: true, value: { older: [], dropOlder } });
    },
    state: () => seen.state,
    stop: async () => {
      seen.stopped += 1;
      for (const { answer } of held) {
        answer({ ok: false, code: 'off', message: 'the daemon is stopping' });
      }
      return Promise.resolve();
    },
  };
  const engineAlive = (count: number, diedAtMonoMs: number | null): void => {
    seen.state = { ...seen.state, engines: enginesOf(count, diedAtMonoMs) };
  };
  return { pob, held, seen, engineAlive };
};

type AgentDoors = NonNullable<Peers['agentDoors']>;

const unused = async (): Promise<never> => Promise.reject(new Error('this door is not asked'));
type Listed = Extract<
  Awaited<ReturnType<AgentDoors['characters']>>,
  { readonly ok: true }
>['answer'];

/** GGG's list of one character. */
export const listedAs = (name: string): Listed => ({
  ok: true,
  ...{ account: 'a', cached: false, ageMinutes: 0 },
  fetchedAt: new Date(NOW).toISOString(),
  characters: [
    { name, league: LeagueIdSchema.parse('Standard'), class: 'Chronomancer', level: 71 },
  ],
});

/** The agent module's doors: one a test does not name is not asked. */
export const doorsWith = (over: Partial<AgentDoors>): AgentDoors => ({
  ...{ search: unused, price: unused, rates: unused, ninja: unused, itemFilters: unused },
  ...{ character: unused, characters: unused, buildSite: unused, ladder: unused },
  ...over,
});

type PobOptions = {
  /** Why no Path of Building is here. Absent = it is. */
  readonly off?: string;
  readonly settings?: object;
  /** What the store's meta holds by key. Absent = nothing. */
  readonly meta?: Readonly<Record<string, string>>;
  /** The real commands over an engine that is played, in place of the kit's three. */
  readonly real?: Pob;
  /** The held builds and the measurement of a waystone. Absent = no build is held. */
  readonly waystone?: WaystoneBench;
  /** Whether a price is asked for. Absent = no price module. */
  readonly pricing?: () => boolean;
  /** The characters GGG lists. Absent = the agent module is off. */
  readonly agentDoors?: AgentDoors;
  /** A real loopback socket instead of `inject`. */
  readonly listen?: true;
};

const NO_BUILD: WaystoneBench = {
  builds: { list: async () => Promise.resolve([]), get: async () => Promise.resolve(null) },
  measure: async () => Promise.resolve({ ok: false, error: 'the kit measures nothing' }),
  pin: '',
} as const;

const openedOf = (o: PobOptions, pob: Pob) =>
  o.off === undefined
    ? {
        ok: true as const,
        value: { pob: o.real ?? pob, versions: VERSIONS, waystone: o.waystone ?? NO_BUILD },
      }
    : { ok: false as const, error: o.off };

const portOf = (app: FastifyInstance): number => {
  const address = app.server.address();
  return typeof address === 'object' && address !== null ? address.port : PORT;
};

const callerOf = (app: FastifyInstance) => {
  const call = async (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    { payload, headers = {} }: { readonly payload?: string; readonly headers?: object } = {},
  ) =>
    app.inject({
      method,
      url,
      headers: {
        host: `127.0.0.1:${String(portOf(app))}`,
        'x-apt-token': TOKEN,
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(payload === undefined ? {} : { payload }),
    });
  const run = async (command: string, args: object = {}) => {
    const answer = await call('POST', '/pob/run', { payload: JSON.stringify({ command, args }) });
    const body = parseJsonText(answer.body);
    return { status: answer.statusCode, body: body.ok ? body.value : body.error };
  };
  /** A call over the real socket; the test's own signal hangs it up. */
  const overSocket = async (path: string, body: string, signal: AbortSignal): Promise<Response> =>
    loopbackFetch(portOf(app), path, {
      signal,
      method: 'POST',
      headers: {
        'x-apt-token': TOKEN,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body,
    });
  return { call, run, overSocket };
};

const startPob = async (o: PobOptions) => {
  const app = createServer({
    port: o.listen === true ? 0 : PORT,
    token: TOKEN,
    logger: pino({ level: 'silent' }),
  });
  // A body limit of the daemon's other routes, seen beside this module's own.
  app.post('/other', async () => Promise.resolve('other'));
  const fake = fakePob();
  const time = fakeClock();
  const logged: string[] = [];
  const off: string[] = [];
  const context = testModuleContext('pob');
  const started = await defineModule(
    pobDefinition({
      commands: o.real === undefined ? commands() : POB_COMMANDS,
      open: async () => Promise.resolve(openedOf(o, fake.pob)),
    }),
  ).start(
    testModuleContext('pob', {
      routes: app,
      logger: pino({ level: 'info' }, { write: (text: string) => logged.push(text) }),
      store: {
        ...context.store,
        meta: { ...context.store.meta, get: (key) => ({ ok: true, value: o.meta?.[key] ?? null }) },
      },
      peers: {
        ...context.peers,
        ...(o.pricing === undefined ? {} : { pricing: o.pricing }),
        ...(o.agentDoors === undefined ? {} : { agentDoors: o.agentDoors }),
      },
      // A macrotask, or a wait in a loop would never let the test go on.
      clock: { ...context.clock, nowMs: () => NOW, monoMs: time.clock.now, sleep: nextMacrotask },
      status: {
        fail: (error) => {
          off.push(error.message);
        },
        off: (reason) => {
          off.push(reason);
        },
      },
    }),
    o.settings ?? {},
  );
  if (o.listen === true) {
    await app.listen({ port: 0, host: '127.0.0.1' });
  }
  return {
    ...fake,
    ...callerOf(app),
    time,
    logged,
    off,
    provides: started.provides,
    port: () => portOf(app),
    stop: async () => started.stop?.(),
    close: async () => {
      // As the daemon's stop does: a hung-up caller's spare connection would hold the close for seconds.
      app.server.closeAllConnections();
      await app.close();
    },
  };
};

export type PobRig = Awaited<ReturnType<typeof startPob>>;

/** Starts rigs for one test file; `stopAll` is its `afterEach`. */
export const pobRigs = () => {
  const rigs: PobRig[] = [];
  const start = async (o: PobOptions = {}): Promise<PobRig> => {
    const rig = await startPob(o);
    rigs.push(rig);
    return rig;
  };
  const stopAll = async (): Promise<void> => {
    for (const rig of rigs.splice(0)) {
      await rig.stop();
      await rig.close();
    }
  };
  return { start, stopAll };
};

export const EVENT_STREAM = { accept: 'application/json, text/event-stream' } as const;

const ToolAnswerSchema = z.object({
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string() })),
  }),
});

/** One tool call by hand: the event's one message. */
export const toolCall = async (rig: PobRig, name: string, args: object) => {
  const answer = await rig.call('POST', '/pob/mcp', {
    payload: JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
    headers: EVENT_STREAM,
  });
  const message = /^data: (.+)$/mu.exec(answer.body)?.[1] ?? '';
  const parsed = parseJson(message, ToolAnswerSchema, 'tool answer');
  if (!parsed.ok) {
    throw new Error(`no tool answer: ${String(answer.statusCode)} ${answer.body}`);
  }
  return parsed.value.result;
};
