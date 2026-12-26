// The character doors' test rig (S35 R1-R10, S46): an in-memory archive and PoB2 folder, fake clocks, a bank spy, a fake
// OAuth host with its token renewal, fake PoE1 calls and the scrubbed fixtures. Test code only.
import { parseJsonText } from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import type { Result } from '@exile-workbench/contracts';
import type {
  BankRequest,
  Grant,
  TransportFailure,
  TransportRequest,
  TransportResponse,
} from '../../bank/types.ts';
import type { AgentArchiveLine } from '../archive-line.ts';
import { toAgentAnswer, type AgentDoorOutcome } from '../refusal.ts';
import { createCharacterAllowance } from './allowance.ts';
import type { AgentCharactersDeps } from './index.ts';
import type { Poe1CallResult, Poe1CharacterDeps } from './poe1.ts';
import type { Poe2CharacterDeps } from './poe2.ts';
import type { CharacterArchive, CharacterRow } from './replay-plan.ts';
import {
  createPob2Renewer,
  type Pob2PruneAsk,
  type Pob2RenewFiles,
} from '../../session/pob2-renew.ts';

export const TOKEN = 'TOKEN-CANARY-3d9e1f7a';
export const COOKIE = 'COOKIE-CANARY-b81c55e2';
export const ACCOUNT = 'Account1#0001';
/** 2026-09-17T08:00:00.000Z, the fixtures' `fetchedAt`. */
const FETCHED = 1_789_632_000_000;
export const NOW_SEC: number = FETCHED / 1000;
export const SETTINGS = 'C:\\pob2\\src\\Settings.xml';

export const member = (o: unknown, key: string): unknown =>
  typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;

/** A scrubbed fixture of packages/contracts/fixtures/agent. */
export const fixture = (name: 'agent-character.json' | 'agent-character-poe2.json'): unknown => {
  const json = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${name}`));
  if (!json.ok) {
    throw new Error(`fixture ${name} is not JSON`);
  }
  return json.value;
};

/** `errors.<key>.body.error` of a fixture. */
export const fixtureError = (fx: unknown, key: string): string =>
  String(member(member(member(member(fx, 'errors'), key), 'body'), 'error'));

export const text = (v: unknown): string => JSON.stringify(v);

export const settingsXml = (expiry: number | string): string =>
  `<?xml version="1.0"?>\n<PathOfBuilding2>\n\t<Accounts lastToken="${TOKEN}" lastRefreshToken="REFRESH-X" tokenExpiry="${String(expiry)}"/>\n</PathOfBuilding2>\n`;

export const SIGNAL: AbortSignal = new AbortController().signal;

export const errorOf = (
  outcome: AgentDoorOutcome<unknown>,
): { readonly status: number; readonly error: string } => {
  if (outcome.ok) {
    return { status: 200, error: '' };
  }
  const answer = toAgentAnswer(outcome.failure);
  return { status: answer.status, error: answer.body.error };
};

type Reply = { readonly status: number; readonly body: string };

type MemoryHooks = {
  /** The rename throws EPERM this many times (Infinity = always) and moves nothing then. */
  readonly renameFails?: number;
  /** Every write throws EACCES (the temp probe fails). */
  readonly writeFails?: boolean;
  /** Another writer changes Settings.xml once, at the second write (the new pass; the first is the probe). */
  readonly beforeRename?: (text: string) => string;
  /** Another writer changes the renamed file once, right after the rename. */
  readonly afterRename?: (text: string) => string;
  /** Reads of Settings.xml throw EBUSY this many times after the rename. */
  readonly readBusyAfterRename?: number;
};

const held = (code: string): Error => Object.assign(new Error(code), { code });

/** S46: the pob module's `patiently` as the daemon injects it, with no wait: 3 more tries on a held file. */
const patientlyNow = async <T>(call: () => Promise<T>): Promise<T> => {
  for (let retry = 0; ; retry += 1) {
    try {
      return await call();
    } catch (error) {
      const code: unknown = Reflect.get(Object(error), 'code');
      if (retry >= 3 || !['EBUSY', 'EPERM', 'EACCES'].includes(String(code))) {
        throw error;
      }
    }
  }
};

type MemoryFiles = {
  readonly files: Pob2RenewFiles;
  /** Each write and rename in order, beside what the test itself logs. */
  readonly log: string[];
  readonly temps: string[];
  readonly text: (path: string) => string | undefined;
  readonly paths: () => readonly string[];
};

const decode = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

type Folder = {
  readonly byPath: Map<string, Uint8Array>;
  readonly hooks: MemoryHooks;
  readonly log: string[];
  readonly temps: string[];
  readonly counts: { renameFails: number; busy: number; renamed: boolean; writes: number };
};

const change = (f: Folder, path: string, edit: ((text: string) => string) | undefined): void => {
  const bytes = f.byPath.get(path);
  if (edit !== undefined && bytes !== undefined) {
    f.byPath.set(path, new TextEncoder().encode(edit(decode(bytes))));
  }
};

/** The writes of the folder, each planted failure and other writer in its place. */
const writesOf = (
  f: Folder,
): Pick<Pob2RenewFiles, 'writeFlushed' | 'replaceFile' | 'removeFile'> => {
  const { byPath, hooks, log, temps, counts } = f;
  return {
    writeFlushed: async (path, bytes) => {
      if (hooks.writeFails === true) {
        throw held('EACCES');
      }
      log.push(`write ${path}`);
      temps.push(path);
      byPath.set(path, bytes.slice());
      counts.writes += 1;
      if (counts.writes === 2) {
        change(f, SETTINGS, hooks.beforeRename);
      }
      await Promise.resolve();
    },
    replaceFile: async (from, to) => {
      const bytes = byPath.get(from);
      if (counts.renameFails > 0 || bytes === undefined) {
        counts.renameFails -= 1;
        throw held('EPERM');
      }
      log.push(`rename ${to}`);
      byPath.delete(from);
      byPath.set(to, bytes);
      if (!counts.renamed) {
        change(f, to, hooks.afterRename);
      }
      counts.renamed = true;
      await Promise.resolve();
    },
    removeFile: async (path) => {
      byPath.delete(path);
      await Promise.resolve();
    },
  };
};

/** S46: an in-memory folder with the renewal's reads, writes and one-step rename; text kept byte-exact (a BOM included). */
const memoryFiles = (
  initial: Readonly<Record<string, string>>,
  hooks: MemoryHooks = {},
): MemoryFiles => {
  const byPath = new Map(Object.entries(initial).map(([p, t]) => [p, new TextEncoder().encode(t)]));
  const counts = { renameFails: hooks.renameFails ?? 0, busy: 0, renamed: false, writes: 0 };
  const f: Folder = { byPath, hooks, log: [], temps: [], counts };
  return {
    log: f.log,
    temps: f.temps,
    text: (path) => {
      const bytes = byPath.get(path);
      return bytes === undefined ? undefined : decode(bytes);
    },
    paths: () => [...byPath.keys()].sort((a, b) => Number(a > b) - Number(a < b)),
    files: {
      kind: async (path) => await Promise.resolve(byPath.has(path) ? 'file' : 'absent'),
      readRange: async (path, start, length) => {
        if (counts.renamed && path === SETTINGS && counts.busy < (hooks.readBusyAfterRename ?? 0)) {
          counts.busy += 1;
          throw held('EBUSY');
        }
        return await Promise.resolve(
          (byPath.get(path) ?? new Uint8Array(0)).slice(start, start + length),
        );
      },
      ...writesOf(f),
    },
  };
};

export type RigOptions = {
  readonly poe2?: (req: TransportRequest) => Reply;
  readonly poe1?: Partial<Record<'list' | 'items' | 'passives', () => Poe1CallResult>>;
  /** Settings.xml's text; absent = no file; null = the setting is unset. */
  readonly settings?: string | null;
  readonly storeClosed?: boolean;
  /** `hold`: the grant waits for the abort and answers stopped; `late`: it answers granted only after the abort. */
  readonly grant?: Grant | 'hold' | 'late';
  /** S46: GGG's answer to the pass renewal (`hold` = none until the abort; `fail` = the transport's); absent = a 500. */
  readonly renewal?: () => RenewalReply;
  /** S46: whether a PoB2 process runs, per check in turn (the last one repeats); `throws` = the read fails. */
  readonly running?: boolean | 'throws' | readonly boolean[];
  /** S46: the copy throws. */
  readonly copyFails?: boolean;
  /** S46 R7: the prune of old copies answers only when its signal ends. */
  readonly pruneHangs?: boolean;
  /** S46: the in-memory folder's planted failures. */
  readonly mem?: MemoryHooks;
};

export type RenewalReply = Reply | { readonly fail: TransportFailure['cause'] } | 'hold';

const failed = (cause: TransportFailure['cause']): Result<never, TransportFailure> => ({
  ok: false,
  error: { kind: 'transport', cause, status: null, detail: `${cause} canary`, retryAfterMs: null },
});

const renewalAnswer = async (
  reply: RenewalReply,
  signal: AbortSignal,
): Promise<Result<TransportResponse, TransportFailure>> => {
  if (reply === 'hold') {
    return await new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        resolve(failed('aborted'));
      });
    });
  }
  return await Promise.resolve(
    'fail' in reply ? failed(reply.fail) : { ok: true, value: answerOf(reply) },
  );
};

const runningOf = (o: RigOptions): (() => Promise<boolean>) => {
  const turns = { next: 0 };
  return async () => {
    if (o.running === 'throws') {
      throw new Error('tasklist failed');
    }
    const list = typeof o.running === 'object' ? o.running : [o.running ?? false];
    const answer = list[Math.min(turns.next, list.length - 1)] ?? false;
    turns.next += 1;
    return await Promise.resolve(answer);
  };
};

/** An archive over an array, `freshOf` the newest row of the key that holds the half. */
const fakeArchive = (rows: CharacterRow[]): CharacterArchive => ({
  insert: async (row) => {
    rows.push({ ...row, id: rows.length + 1 });
    return await Promise.resolve({ ok: true, value: rows.length });
  },
  freshOf: (key) => ({
    ok: true,
    value:
      rows.findLast(
        (r) =>
          r.game === key.game &&
          r.account === key.account &&
          r.name === key.name &&
          r.ts >= key.sinceTs &&
          r[key.half] !== null,
      ) ?? null,
  }),
});

type Spies = {
  readonly grants: BankRequest[];
  readonly sent: string[];
  readonly poe1Calls: string[];
  /** Each read of PoB2's Settings.xml (the login read). */
  readonly reads: string[];
  /** The token of each send's call (the bearer, or the refresh token of a renewal). */
  readonly tokens: string[];
  /** S46: each copy of Settings.xml, `<target>=<text>`. */
  readonly copies: string[];
  /** S46: the signal of each renewal request. */
  readonly signals: AbortSignal[];
  /** S46 R7: each prune of old copies, as asked. */
  readonly prunes: Pob2PruneAsk[];
};

const answerOf = (reply: Reply): TransportResponse => ({
  status: reply.status,
  headers: {},
  body: new TextEncoder().encode(reply.body),
});

const holdGrant = async (signal: AbortSignal, onAbort: Grant): Promise<Grant> =>
  await new Promise<Grant>((resolve) => {
    signal.addEventListener('abort', () => {
      resolve(onAbort);
    });
  });

type Poe2Parts = {
  readonly mem: MemoryFiles;
  readonly setTimer: (ms: number, fn: () => void) => () => void;
  readonly now: () => number;
};

/** S46 R7: the renewer's prune, recorded; `pruneHangs` answers only when its signal ends. */
const pruneOf =
  (o: RigOptions, spies: Spies) =>
  async (ask: Pob2PruneAsk): Promise<void> => {
    spies.prunes.push(ask);
    await (o.pruneHangs === true
      ? new Promise<void>((resolve) => {
          ask.signal.addEventListener('abort', () => {
            resolve();
          });
        })
      : Promise.resolve());
  };

const fakePoe2 = (o: RigOptions, spies: Spies, parts: Poe2Parts): Poe2CharacterDeps => {
  const upstream = member(fixture('agent-character-poe2.json'), 'upstream');
  const replyOf = (req: TransportRequest): Reply =>
    o.poe2?.(req) ??
    (req.path === '/character/poe2'
      ? { status: 200, body: text(member(upstream, 'characters')) }
      : { status: 200, body: text(member(upstream, 'character')) });
  const transportFor: Poe2CharacterDeps['transportFor'] = (call) => ({
    identity: { id: 'own', account: null, exit: 'direct' },
    send: async (req, signal) => {
      spies.sent.push(req.path);
      spies.tokens.push(call.token);
      if (req.path === '/oauth/token') {
        parts.mem.log.push('request');
        spies.signals.push(signal);
        return await renewalAnswer(o.renewal?.() ?? { status: 500, body: '' }, signal);
      }
      return await Promise.resolve({ ok: true as const, value: answerOf(replyOf(req)) });
    },
  });
  const files = parts.mem.files;
  const renewer = createPob2Renewer({
    files,
    pob2Running: runningOf(o),
    keepCopy: async (target, bytes) => {
      if (o.copyFails === true) {
        throw new Error('disk full');
      }
      parts.mem.log.push('copy');
      spies.copies.push(`${target}=${new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)}`);
      return await Promise.resolve({ path: `copy-${String(spies.copies.length)}` });
    },
    pruneCopies: pruneOf(o, spies),
    transportFor,
    setTimer: parts.setTimer,
    now: parts.now,
    patiently: patientlyNow,
  });
  return {
    files: {
      kind: async (path) => {
        spies.reads.push(path);
        return await files.kind(path);
      },
      readRange: files.readRange,
    },
    settingsPath: () => (o.settings === null ? null : SETTINGS),
    acquire: async (req, signal) => {
      spies.grants.push(req);
      return o.grant === 'hold' || o.grant === 'late'
        ? await holdGrant(signal, { kind: o.grant === 'late' ? 'granted' : 'stopped' })
        : await Promise.resolve(o.grant ?? { kind: 'granted' });
    },
    observe: () => undefined,
    transportFor,
    renew: renewer.renew,
  };
};

const fakePoe1 = (o: RigOptions, spies: Spies): Poe1CharacterDeps => {
  const upstream = member(fixture('agent-character.json'), 'upstream');
  const call =
    (half: 'list' | 'items' | 'passives', body: string) => async (): Promise<Poe1CallResult> => {
      spies.poe1Calls.push(half);
      return await Promise.resolve(o.poe1?.[half]?.() ?? { ok: true, text: body });
    };
  return {
    list: call('list', text(member(upstream, 'characters'))),
    items: call('items', text(member(upstream, 'items'))),
    passives: call('passives', text(member(upstream, 'passives'))),
  };
};

/** A fake monotonic timer list; `advance` moves both clocks and fires what is due. */
const fakeClocks = () => {
  const clock = { wall: FETCHED, mono: 0 };
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  return {
    clock,
    setTimer: (ms: number, fn: () => void) => {
      const timer = { at: clock.mono + ms, fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    advance: (ms: number) => {
      clock.wall += ms;
      clock.mono += ms;
      for (const t of timers.filter((x) => x.live && x.at <= clock.mono)) {
        t.live = false;
        t.fn();
      }
    },
  };
};

/** The whole rig: an in-memory archive, fake clocks, a bank spy, a fake OAuth host and fake PoE1 calls. */
export type Rig = Spies & {
  readonly deps: AgentCharactersDeps;
  readonly rows: CharacterRow[];
  readonly lines: AgentArchiveLine[];
  readonly advance: (ms: number) => void;
  /** PoB2's folder in memory: Settings.xml when `settings` is a text. */
  readonly mem: MemoryFiles;
};

export const rig = (o: RigOptions): Rig => {
  const rows: CharacterRow[] = [];
  const lines: AgentArchiveLine[] = [];
  const spies: Spies = {
    grants: [],
    sent: [],
    poe1Calls: [],
    reads: [],
    tokens: [],
    copies: [],
    signals: [],
    prunes: [],
  };
  const clocks = fakeClocks();
  const mem = memoryFiles(typeof o.settings === 'string' ? { [SETTINGS]: o.settings } : {}, o.mem);
  const archive = fakeArchive(rows);
  const deps: AgentCharactersDeps = {
    allowance: createCharacterAllowance(() => clocks.clock.mono),
    archiveOf: () => (o.storeClosed === true ? null : archive),
    accountName: () => ACCOUNT,
    wallMs: () => clocks.clock.wall,
    monotonic: () => clocks.clock.mono,
    setTimer: clocks.setTimer,
    cookie: async () => await Promise.resolve(COOKIE),
    appendLine: (line) => {
      lines.push(line);
    },
    poe2: fakePoe2(o, spies, { mem, setTimer: clocks.setTimer, now: () => clocks.clock.mono }),
    poe1: fakePoe1(o, spies),
  };
  return { deps, rows, lines, ...spies, advance: clocks.advance, mem };
};
