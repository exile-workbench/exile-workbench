// Test kit of the vision module: a scripted ew-vision.exe, the program's lines of a drawn screen, a small item table, both games' held passes and the module behind the daemon's guards. Test code only.
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { fakeClock, flush, loopbackFetch } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  parseJson,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import {
  VisionAnswerSchema,
  type VisionAnswer,
  type VisionRequest,
} from '@exile-workbench/contracts/vision';
import type { GameData, GemKind, ItemName } from '@exile-workbench/game-data';
import {
  buildNinjaView,
  poe1RatesOf,
  priceExchange,
  rateTableOf,
  splitDense,
  toAgentRates,
} from '@exile-workbench/pricing';
import type { Spawn } from '@exile-workbench/workers';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { defineModule, type BaseContext, type Peers } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { visionDefinition } from './index.ts';

const NOW = 1_800_000_000_000;
const PORT = 17_863;
const TOKEN = 'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4';
const SHA = 'a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0';

const unused = (): never => {
  throw new Error('not used');
};

// ---- the program

type Run = {
  readonly args: readonly string[];
  /** Writes the lines and ends with the code. */
  readonly print: (lines: readonly string[], code?: number) => void;
  /** Writes the lines and waits. */
  readonly speak: (lines: readonly string[]) => void;
  /** What the daemon wrote to its stdin, null with none piped. */
  readonly heard: readonly string[] | null;
  readonly isAlive: () => boolean;
};

/** A child that says nothing until the test speaks for it; `--check` answers `check` by itself, null = it hangs. */
export const scriptedProgram = (check: readonly string[] | null = ['{"ready":true}']) => {
  const runs: Run[] = [];
  const spawn: Spawn = ({ args, options }) => {
    const heard: string[] = [];
    const out: ((chunk: string) => void)[] = [];
    const closed = Promise.withResolvers<number | null>();
    const state = { alive: true };
    const end = (code: number | null): void => {
      state.alive = false;
      closed.resolve(code);
    };
    const speak: Run['speak'] = (lines) => {
      for (const write of out) {
        write(lines.map((line) => `${line}\n`).join(''));
      }
    };
    const print: Run['print'] = (lines, code = 0) => {
      speak(lines);
      end(code);
    };
    runs.push({
      args,
      print,
      speak,
      heard: options.stdio[0] === 'pipe' ? heard : null,
      isAlive: () => state.alive,
    });
    if (args[0] === '--check' && check !== null) {
      queueMicrotask(() => {
        print(check);
      });
    }
    return {
      pid: 4242,
      onStdout: (fn) => {
        out.push(fn);
      },
      onStderr: () => undefined,
      onError: () => undefined,
      onClose: (fn) => {
        closed.promise.then(fn, () => undefined);
      },
      kill: () => {
        end(null);
      },
      say: (text) => {
        heard.push(text);
      },
    };
  };
  const reads = (): readonly Run[] => runs.filter(({ args }) => args[0] === '--game');
  return { spawn, reads, alive: () => runs.filter((run) => run.isAlive()).length };
};

/** One line of the program: `text` as one word, its centre at `x`, `y`. */
export const printed = (text: string, x: number, y: number): string => {
  const w = text.length * 12;
  const box = { x: x - w / 2, y: y - 11, w, h: 22 };
  return JSON.stringify({ ...box, words: [{ ...box, text }] });
};

export const DONE = '{"done":true,"w":2560,"h":1440}';

/** The reward list: every row ends at one right edge. */
export const printedList = (rows: readonly string[]): readonly string[] => [
  ...rows.map((text, i) => printed(text, 900 - text.length * 6, 200 + i * 50)),
  DONE,
];

export const printedCard = (name: string, second: string): readonly string[] => [
  printed('CURIO DISPLAY', 1000, 200),
  printed(name, 1000, 260),
  printed(second, 1000, 310),
  DONE,
];

// ---- the program file

const EXE = 'MZ the vision program';

/** ew-vision.exe and the file naming its hash, both good; null = the file is missing. */
export const programFiles =
  (changed: { readonly exe?: null; readonly hash?: string | null } = {}) =>
  (path: string): Result<Uint8Array, string> => {
    const hash = createHash('sha256').update(EXE).digest('hex');
    const files = { exe: EXE, hash: `${hash}\n`, ...changed } as const;
    const content = path.endsWith('.exe') ? files.exe : files.hash;
    return content === null
      ? { ok: false, error: 'ENOENT' }
      : { ok: true, value: new TextEncoder().encode(content) };
  };

// ---- the data and the prices

const item = (name: string, tag: string | null = null): ItemName => ({
  name,
  refName: name,
  kind: 'item',
  tradeTag: tag === null ? null : CurrencyIdSchema.parse(tag),
  bases: [],
});

const stilettoUnique = (name: string): ItemName => ({
  ...item(name),
  kind: 'unique',
  bases: ['Stiletto'],
});

const gem = (name: string, kind: GemKind): ItemName => ({
  ...item(name),
  kind: 'gem',
  gem: [kind],
});

/** Nine gems, none of them with a poe.ninja line. */
const gems = (): readonly ItemName[] => [
  ...['Rain of Blades', 'Wardbound Minions', 'Voltaic Barrier', 'Hollow Shell'].map((name) =>
    gem(name, 'skill'),
  ),
  ...['Explosive Transmutation', 'Animus Splinters'].map((name) => gem(name, 'skill')),
  ...['Runic Infusion', 'Runic Extraction', 'Fist Of Kalguur'].map((name) => gem(name, 'support')),
];

const itemNames = (): readonly ItemName[] => [
  ...gems(),
  gem(LINEAGE, 'support'),
  item('Uncut Spirit Gem'),
  item('Chaos Orb', 'chaos'),
  item('Divine Orb', 'divine'),
  item('Orb of Alchemy', 'alch'),
  ...['Orb of Fusing', 'Ward Rune', ...Object.keys(exchangeLines())]
    .filter((name) => name !== LINEAGE)
    .map((name) => item(name)),
  ...['Replica Bloodplay', 'Bloodplay', 'Carnage Heart'].map(stilettoUnique),
];

const gameData = (): GameData => ({
  buildInput: unused,
  buildListingInput: unused,
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
  itemNames,
});

const runeLine = (divines: number, more: object = {}) => ({
  type: 'Runes',
  divines,
  chaos: divines * 200,
  thin: false,
  ...more,
});

/** A support gem poe.ninja does have a line of. */
const LINEAGE = "Rakiata's Flow";

/** The names poe.ninja holds an exchange line of: one of them barely traded, one held back after a spike. */
const exchangeLines = () => ({
  [LINEAGE]: runeLine(2),
  'Rune of Vitality': runeLine(0.05),
  'Rune of Reach': runeLine(0.02),
  'Ancient Rune of Dueling': runeLine(1.1),
  "Artificer's Orb": runeLine(0.0075),
  "Armourer's Scrap": runeLine(0.0015, { thin: true }),
  'Greater Adept Rune': runeLine(0.06),
  'Rune of the Blossom': runeLine(0.175, { spike: { raw: 0.7, dearest: 0.175 } }),
  'Lesser Ward Rune': runeLine(0.00002),
  'Rune of Foundations': runeLine(0.02),
  'Uncut Spirit Gem (Level 6)': runeLine(0.01),
  'Uncut Spirit Gem (Level 7)': runeLine(0.004),
});

const uniqueLine = (base: string) => ({
  type: 'UniqueWeapons',
  variant: base,
  divines: 0.1,
  chaos: 20,
  listingCount: 40,
  thin: false,
});

const poe2Table = (readTypes: readonly string[] = NINJA_EXCHANGE_TYPES) =>
  NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos: 200,
    exaltedPerDivine: 400,
    exaltedChaos: 0.5,
    byTradeId: { alch: 0.4, chaos: 1, divine: 200, exalted: 0.5 },
    lines: exchangeLines(),
    readTypes: [...readTypes, 'UniqueWeapons'],
    currencySha256: SHA,
    uniques: {
      Bloodplay: [uniqueLine('Stiletto')],
      'Carnage Heart': [uniqueLine('Onyx Amulet')],
    },
  });

type Pass = 'pass' | 'none' | 'runes-missing';
const ninjaPeer = (pass: Pass): NonNullable<Peers['ninja']> => ({
  view: (league) =>
    buildNinjaView({
      league,
      newestRow:
        pass === 'none'
          ? null
          : {
              id: 7,
              firstDownloadMs: NOW - 60_000,
              table: poe2Table(
                pass === 'pass'
                  ? NINJA_EXCHANGE_TYPES
                  : NINJA_EXCHANGE_TYPES.filter((type) => type !== 'Runes'),
              ),
            },
      heldCurrency: null,
      enabled: true,
      storeReason: null,
      fill: { state: 'idle', waitMs: null },
      wallMs: NOW,
    }),
  rateTableOf,
  priceExchange,
  toAgentRates,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

const ninjaPoe1Peer = (): NonNullable<Peers['ninjaPoe1']> => {
  const currency = [
    { name: 'Divine Orb', chaos: 200 },
    { name: 'Orb of Fusing', chaos: 0.5 },
  ];
  // The marker of a dense body is `{"type":"` (splitDense), so the body is compact.
  const body = JSON.stringify({
    itemOverviews: [
      { type: 'Currency', lines: currency },
      { type: 'UniqueWeapon', lines: [{ name: 'Bloodplay', chaos: 3 }] },
    ],
  });
  const split = splitDense(body);
  const rates = poe1RatesOf(split, { source: 'archived', downloadedMs: NOW, bodySha256: SHA });
  const pass = { split, rates, downloadedMs: NOW } as const;
  return {
    latest: unused,
    priors: unused,
    asked: (league) => ({ id: 1, league, body, ts: NOW, pass }),
    passAgeMs: () => 0,
  };
};

// ---- the module

type VisionOptions = {
  readonly program?: ReturnType<typeof scriptedProgram>;
  readonly files?: ReturnType<typeof programFiles>;
  readonly settings?: object;
  readonly pass?: Pass;
  /** Stands in for the ninja peer's view. */
  readonly ninja?: () => never;
  /** The names in the folder of the kept pictures. */
  readonly pictures?: readonly string[];
  /** A real loopback socket, for a caller that leaves. */
  readonly listen?: true;
};

/** A context whose trade clients and bank count every use and refuse it. */
const visionContext = (app: FastifyInstance, o: VisionOptions) => {
  const time = fakeClock();
  const logged: string[] = [];
  const off: string[] = [];
  const spent = { trade: 0 };
  const spend = (): never => {
    spent.trade += 1;
    throw new Error('a screen read asked for a trade request');
  };
  const league = (): LeagueId => LeagueIdSchema.parse('Standard');
  const ninja = ninjaPeer(o.pass ?? 'pass');
  const ctx: BaseContext = testModuleContext('vision', {
    routes: app,
    logger: pino({ level: 'info' }, { write: (text: string) => logged.push(text) }),
    clock: {
      ...testModuleContext('vision').clock,
      nowMs: () => NOW,
      monoMs: time.clock.now,
      setTimer: time.clock.setTimer,
    },
    gameDataOf: () => ({ ok: true, value: gameData() }),
    poe2League: league,
    leagueOf: league,
    peers: {
      ...basePeers(),
      ninja: o.ninja === undefined ? ninja : { ...ninja, view: o.ninja },
      ninjaPoe1: ninjaPoe1Peer(),
      bankAcquire: spend,
      tradeFor: spend,
      get trade2() {
        return spend();
      },
    },
    status: {
      fail: unused,
      off: (reason) => {
        off.push(reason);
      },
    },
  });
  return { ctx, time, logged, off, spent };
};

/** The overlay's calls: an injected read, and one over a real socket whose returned abort hangs it up. */
const callerOf = (app: FastifyInstance) => {
  const post = async (payload: unknown, headers: object = {}) =>
    app.inject({
      method: 'POST',
      url: '/vision/read',
      headers: {
        host: `127.0.0.1:${String(PORT)}`,
        'x-apt-token': TOKEN,
        'content-type': 'application/json',
        ...headers,
      },
      payload: JSON.stringify(payload),
    });
  const ask = async (request: Partial<VisionRequest> = {}): Promise<VisionAnswer> => {
    const answer = await post({ game: 'poe2', cursor: { x: 1000, y: 290 }, ...request });
    const parsed = parseJson(answer.body, VisionAnswerSchema, 'VisionAnswer');
    if (!parsed.ok) {
      throw new Error(`no VisionAnswer: ${String(answer.statusCode)} ${answer.body}`);
    }
    return parsed.value;
  };
  const leaver = async (): Promise<AbortController> => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const caller = new AbortController();
    loopbackFetch(typeof address === 'object' ? (address?.port ?? 0) : 0, '/vision/read', {
      signal: caller.signal,
      method: 'POST',
      headers: { 'x-apt-token': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ game: 'poe2', cursor: { x: 0, y: 0 } }),
    }).catch(() => undefined);
    return caller;
  };
  return { post, ask, leaver };
};

export type VisionRig = Awaited<ReturnType<typeof startVision>>;

/** The module behind the daemon's guards, its clock by hand and its log lines kept. */
const startVision = async (o: VisionOptions) => {
  const program = o.program ?? scriptedProgram();
  const app = createServer({
    port: o.listen === true ? 0 : PORT,
    token: TOKEN,
    logger: pino({ level: 'silent' }),
  });
  const { ctx, ...seen } = visionContext(app, o);
  const unsure = join(ctx.dataDir, 'vision', 'unsure');
  const pictures = new Set(o.pictures?.map((name) => join(unsure, name)));
  const module = defineModule(
    visionDefinition({
      spawn: program.spawn,
      readFile: o.files ?? programFiles(),
      pictures: {
        listNames: async (dir) =>
          Promise.resolve([...pictures].filter((p) => dirname(p) === dir).map((p) => basename(p))),
        removeFile: async (path) => {
          pictures.delete(path);
          return Promise.resolve();
        },
      },
    }),
  );
  const started = await module.start(ctx, o.settings ?? { enabled: true });
  const stop = async (): Promise<void> => {
    await started.stop?.();
  };
  const picturesLeft = (): readonly string[] => [...pictures].map((path) => basename(path));
  return { app, program, picturesLeft, dataDir: ctx.dataDir, ...seen, ...callerOf(app), stop };
};

/** Starts rigs for one test file; `stopAll` is its `afterEach`. */
export const visionRigs = () => {
  const rigs: VisionRig[] = [];
  const start = async (o: VisionOptions = {}): Promise<VisionRig> => {
    const rig = await startVision(o);
    rigs.push(rig);
    await flush();
    return rig;
  };
  const stopAll = async (): Promise<void> => {
    for (const rig of rigs.splice(0)) {
      await rig.stop();
      await rig.app.close();
    }
  };
  return { start, stopAll };
};
