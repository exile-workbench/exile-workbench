// S35 R1-R10, S46: GET /v1/agent/character and GET /v1/agent/characters, wiring only (TS-MOD-17): the doors' deps from the
// module's context, the one allowance the module holds, PoB2's settings path, home's guarded OAuth transport and the one
// renewer of PoB2's pass with its ports (the fs adapter, the process read, the pob module's copy naming).
import {
  AgentCharacterAnswerSchema,
  AgentCharacterPoe2AnswerSchema,
  AgentCharacterQuerySchema,
  AgentCharactersAnswerSchema,
  AgentCharactersQuerySchema,
  type AgentCharacterQuery,
  type AgentCharactersQuery,
  type Game,
} from '@exile-workbench/contracts';
import { win32 } from 'node:path';
import { keepCopyIn, patiently, pruneCopiesIn } from '@exile-workbench/pob';
import {
  createPob2Renewer,
  poe1CharacterDepsOf,
  runAgentCharacter,
  runAgentCharacters,
  type AgentCharactersDeps,
  type CharacterAllowance,
  type OAuthCall,
  type TradeTransport,
} from '@exile-workbench/trade';
import { z } from 'zod';
import { createFsAdapter, type FsAdapter } from '../../../adapters/fs.ts';
import type { BaseContext } from '../../../define-module.ts';
import { serveQueryDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';

/** S35 R3: the PoE2 doors' answer while the root built no OAuth transport (no contact or no DPAPI). */
export const NOT_WIRED = 'PoE2 character doors are not wired: no own transport';

const storeOf = (ctx: BaseContext, game: Game) => {
  const found =
    ctx.storeFor?.(game) ?? (game === 'poe2' ? { ok: true as const, value: ctx.store } : null);
  return found?.ok === true ? found.value : null;
};

const NO_CLIENT = {
  ok: false,
  error: { kind: 'refused', reason: 'stopped', retryAfterMs: null, detail: 'no PoE1 client' },
} as const;

/** What the module holds for both doors: the one allowance of the daemon, PoB2's settings file, the line appender. */
type CharactersOwn = {
  readonly allowance: CharacterAllowance;
  readonly pob2Settings: string | null;
  readonly archive: AgentRouteParts['archive'];
};

/** S46: PoB2's image names: the portable one seen on the user's PC (18.12.2026) and the installed one. */
const POB2_EXES = ['Path{space}of{space}Building-PoE2.exe', 'Path of Building-PoE2.exe'] as const;

const exesIn = async (fs: Pick<FsAdapter, 'listNames'>, dir: string): Promise<readonly string[]> =>
  (await fs.listNames(dir)).filter((name) => /\.exe$/iu.test(name));

/**
 * S46 D-S46-2, review W3: PoB2 runs when one of its known names, or an exe of its folder (above Settings.xml's `src`) or
 * of its `runtime` folder runs. Any exe there counts, its updater included: a false "running" only holds the renewal back.
 * A listing that fails throws, and the renewer sends nothing then.
 */
export const pob2RunningOf =
  (fs: Pick<FsAdapter, 'listNames' | 'processRunning'>) =>
  async (settingsPath: string): Promise<boolean> => {
    const root = win32.dirname(win32.dirname(settingsPath));
    const found = [await exesIn(fs, root), await exesIn(fs, win32.join(root, 'runtime'))].flat();
    return await fs.processRunning([...new Set([...found, ...POB2_EXES])]);
  };

/** S46 R7, review W2: the prune of PoB2's old Settings copies; what stays is logged by path and code, never by its bytes. */
export const pruneCopiesOf =
  (
    fs: Parameters<typeof pruneCopiesIn>[0]['files'],
    ctx: { readonly dataDir: string; readonly logger: Pick<BaseContext['logger'], 'warn'> },
  ) =>
  async (ask: Parameters<typeof pruneCopiesIn>[1]): Promise<void> => {
    const { failed } = await pruneCopiesIn({ files: fs, dataDir: ctx.dataDir }, ask);
    for (const { path, reason } of failed) {
      ctx.logger.warn({ path, reason }, 'an old copy of PoB2 Settings.xml was not removed');
    }
  };

/** The process check of PoB2's renewal: the context's (a test's own list), else the machine's. */
export const processCheckOf = (
  ctx: Pick<BaseContext, 'processRunning'>,
  disk: Pick<FsAdapter, 'processRunning'>,
): FsAdapter['processRunning'] => ctx.processRunning ?? disk.processRunning;

/** The doors' deps over the module's context; each read (store, client, cookie, settings path) happens per call. */
const charactersDepsOf = (ctx: BaseContext, o: CharactersOwn): AgentCharactersDeps => {
  const disk = createFsAdapter();
  const fs = { ...disk, processRunning: processCheckOf(ctx, disk) };
  const transportFor = (call: OAuthCall): TradeTransport => {
    const oauth = ctx.trade.oauth ?? null;
    if (oauth === null) {
      throw new Error(NOT_WIRED);
    }
    return oauth(call);
  };
  // S46 R6: the daemon's one renewer (single flight), built once with the doors' deps.
  const renewer = createPob2Renewer({
    files: fs,
    pob2Running: pob2RunningOf(fs),
    keepCopy: async (target, bytes) =>
      keepCopyIn({ files: fs, dataDir: ctx.dataDir, clock: ctx.clock }, target, bytes),
    pruneCopies: pruneCopiesOf(fs, ctx),
    transportFor,
    setTimer: ctx.clock.setTimer,
    now: ctx.clock.monoMs,
    // Review C1: a held Settings.xml is written and read again the way the pob module's saves are.
    patiently: async (call) => patiently(async (ms) => ctx.clock.sleep(ms), call),
  });
  return {
    allowance: o.allowance,
    archiveOf: (game) => storeOf(ctx, game)?.agent?.characters ?? null,
    accountName: () => ctx.peers.statusNow?.().config.accountName ?? null,
    wallMs: ctx.clock.nowMs,
    monotonic: ctx.clock.monoMs,
    setTimer: ctx.clock.setTimer,
    cookie: async () => {
      const read = await ctx.trade.session?.source();
      return read?.ok === true ? read.value : null;
    },
    // S34 R8: the module's one appender, every door's `agent/<door>` line.
    appendLine: o.archive,
    poe2: {
      files: { kind: fs.kind, readRange: fs.readRange },
      settingsPath: () => o.pob2Settings,
      acquire: async (req, signal) =>
        (await ctx.peers.bankAcquire?.(req, signal)) ?? { kind: 'stopped' },
      observe: (input) => {
        ctx.peers.bankObserve?.(input);
      },
      transportFor,
      renew: renewer.renew,
    },
    poe1: poe1CharacterDepsOf(async (input) => {
      const window = ctx.peers.tradeFor?.('poe1')?.characterWindow;
      return window === undefined ? NO_CLIENT : await window(input);
    }),
  };
};

const notWired = { ok: false, failure: { kind: 'unavailable', text: NOT_WIRED } } as const;

/** The two character doors over one set of deps, so one allowance: the routes and the peer `agentDoors` share them. */
export const charactersDoorsOf = (ctx: BaseContext, own: CharactersOwn) => {
  const deps = charactersDepsOf(ctx, own);
  const isWired = (): boolean => (ctx.trade.oauth ?? null) !== null;
  return {
    one: {
      url: '/agent/character',
      door: 'characters',
      schema: AgentCharacterQuerySchema,
      answer: z.union([AgentCharacterAnswerSchema, AgentCharacterPoe2AnswerSchema]),
      peer: null,
      run: async (
        request: AgentCharacterQuery,
        signal: AbortSignal,
      ): ReturnType<typeof runAgentCharacter> =>
        request.game === 'poe2' && !isWired() ? notWired : runAgentCharacter(deps, request, signal),
    },
    list: {
      url: '/agent/characters',
      door: 'characters',
      schema: AgentCharactersQuerySchema,
      answer: AgentCharactersAnswerSchema,
      peer: null,
      run: async (
        request: AgentCharactersQuery,
        signal: AbortSignal,
      ): ReturnType<typeof runAgentCharacters> =>
        request.game === 'poe2' && !isWired()
          ? notWired
          : runAgentCharacters(deps, request, signal),
    },
  } as const;
};
export const registerCharactersRoutes = (
  scoped: Scoped,
  doors: ReturnType<typeof charactersDoorsOf>,
): void => {
  serveQueryDoor(scoped, doors.one);
  serveQueryDoor(scoped, doors.list);
};
