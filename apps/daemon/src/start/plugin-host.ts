// The host a local module is handed (S27 R3, R11a): its own folder, clock, log and session stores, the own transport factory, and the bank's reads and the exit probe, bound once the bank module registered.
import { join } from 'node:path';
import {
  accountPageOf,
  accountRead,
  createSessionStore,
  sendTimed,
  type Bank,
  type Dpapi,
  type LocalModuleHost,
  type TradeTransport,
  type TransportIdentityId,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import type { Family, Result } from '@exile-workbench/contracts';
import type { Clock } from '../adapters/clock.ts';
import { createFsAdapter } from '../adapters/fs.ts';

/** The daemon's log as the loader and the hosts write it: fields, then the line's name. */
type LocalModulesLog = {
  readonly info: (fields: Readonly<Record<string, unknown>>, line: string) => void;
  readonly warn: (fields: Readonly<Record<string, unknown>>, line: string) => void;
};

/** What the bank module provides once it registered (D-S27P-6). */
export type AttachedBank = Pick<Bank, 'acquire' | 'observe' | 'estimate' | 'statusOf'> & {
  /** The transport of an identity, the own one included. */
  readonly transportOf: (identity: TransportIdentityId) => TradeTransport | null;
  /** S2 R35: the identities `held` names may send again after their credential was refused. */
  readonly reopen: (held: (identity: TransportIdentityId) => boolean) => void;
};

type OwnTransportInput = Parameters<LocalModuleHost['ownTransport']>[0];

export type LocalModuleHostParts = {
  readonly name: string;
  /** `<dataDir>\local\<name>\`, created by the loader. */
  readonly dataDir: string;
  readonly version: string;
  readonly clock: Pick<Clock, 'monoMs' | 'setTimer'>;
  readonly log: LocalModulesLog;
  readonly dpapi: Dpapi;
  /** `unreadable` = a value may be stored that cannot be read. */
  readonly ownSession: () => Promise<Result<string, 'missing' | 'unreadable'>>;
  /** The bare own-transport factory: only compose.ts may name it (S2 R28, X14). */
  readonly ownTransport: (o: OwnTransportInput & { readonly version: string }) => TradeTransport;
  readonly ownAccount: () => string | null;
  /** Null until the bank module registered. */
  readonly bank: () => AttachedBank | null;
  /** Whether the identity is this module's own, false until every module answered. */
  readonly holds: (identity: string) => boolean;
  /** The trade module's account page parser (S16 R24). */
  readonly accountOfPage: (page: string) => string | null;
  /** Aborted as the modules' stops begin: a read in flight ends, a later one is not sent. */
  readonly stopping: AbortSignal;
};

/** One read of a module's identity, the exit probe or the account page. */
const READ_TIMEOUT_MS = 10_000;
const PROBE_FAMILY = 'cdn';
const PROBE_ORIGIN = 'local-module-probe';
const PROBE: TransportRequest = { method: 'GET', path: '/cdn-cgi/trace', body: null } as const;
const ACCOUNT_ORIGIN = 'local-module-account';
const OK_STATUS = 200;
const IP_LINE = /^ip=(\S+)$/mu;

/** One plain sub-folder: no dot, separator, drive or absolute path can be spelled. */
const PLAIN_FOLDER = /^[A-Za-z0-9_-]{1,64}$/u;

type ReadOutcome = 'ok' | 'refused' | 'failed' | 'no-ip' | 'no-account';
/** What a failed read's line may name: the answer's HTTP status and a cause class, never a body, header, detail or value. */
type ReadFault = { readonly status?: number | null; readonly cause: string };
type Read = {
  readonly outcome: ReadOutcome;
  readonly value: string | null;
  readonly fault?: ReadFault;
};

const readAs = (outcome: ReadOutcome, value: string | null = null): Read => ({ outcome, value });

const faultOf = (outcome: 'refused' | 'failed', fault: ReadFault): Read => ({
  outcome,
  value: null,
  fault,
});

type ReadSpec = {
  readonly family: Family;
  readonly origin: string;
  readonly request: TransportRequest;
  readonly read: (answer: TransportResponse) => Read;
};

const ipRead: ReadSpec = {
  family: PROBE_FAMILY,
  origin: PROBE_ORIGIN,
  request: PROBE,
  read: (answer) => {
    if (answer.status !== OK_STATUS) {
      return faultOf('failed', { status: answer.status, cause: 'http' });
    }
    const ip = IP_LINE.exec(new TextDecoder().decode(answer.body))?.[1];
    return ip === undefined ? readAs('no-ip') : readAs('ok', ip);
  },
} as const;

const accountSpec = (parse: LocalModuleHostParts['accountOfPage']): ReadSpec => ({
  ...accountRead(),
  origin: ACCOUNT_ORIGIN,
  read: (answer) => {
    const page = accountPageOf(answer);
    if (!page.ok) {
      return faultOf('failed', { status: answer.status, cause: page.error });
    }
    const account = parse(page.value);
    return account === null ? readAs('no-account') : readAs('ok', account);
  },
});

// R11a, R11b: one grant, one guarded send, one observe. Nothing is archived.
const readOn = async (
  bank: AttachedBank,
  { clock, stopping }: Pick<LocalModuleHostParts, 'clock' | 'stopping'>,
  { identity, spec }: { readonly identity: TransportIdentityId; readonly spec: ReadSpec },
): Promise<Read> => {
  const transport = bank.transportOf(identity);
  if (transport === null) {
    return faultOf('failed', { cause: 'no-transport' });
  }
  const { family, origin } = spec;
  const grant = await bank.acquire({ identity, family, priority: 'background', origin }, stopping);
  if (grant.kind !== 'granted') {
    return faultOf('refused', { cause: grant.kind === 'refused' ? grant.reason : grant.kind });
  }
  const timed = { transport, clock, timeoutMs: READ_TIMEOUT_MS };
  const sent = await sendTimed(timed, spec.request, stopping);
  bank.observe({
    identity,
    family,
    spender: 'own',
    origin,
    priority: 'background',
    status: sent.ok ? sent.value.status : sent.error.status,
    headers: sent.ok ? sent.value.headers : (sent.error.headers ?? {}),
  });
  if (sent.ok) {
    return spec.read(sent.value);
  }
  const { cause, status } = sent.error;
  return faultOf(cause === 'one-sender' ? 'refused' : 'failed', { status, cause });
};

/** S2 R35: the answers that refuse a credential, as the bank's stop reads them. */
const REFUSED_STATUS: readonly number[] = [401, 403] as const;
const ACCOUNT_LINE = 'local-module.account';
const quietKey = (identity: TransportIdentityId, line: string): string =>
  `${identity}\u0000${line}`;

/** The read's value, its outcome, status and cause logged and never the value; null before the bank registered. */
const valueOn = async (
  parts: LocalModuleHostParts,
  read: { readonly identity: TransportIdentityId; readonly spec: ReadSpec },
  { line, quiet }: { readonly line: string; readonly quiet: Set<string> },
): Promise<string | null> => {
  const bank = parts.bank();
  if (bank === null || parts.stopping.aborted) {
    return null;
  }
  const { outcome, value, fault } = await readOn(bank, parts, read).catch(() =>
    faultOf('failed', { cause: 'thrown' }),
  );
  const status = fault?.status ?? null;
  // S2 R35: a refused credential is told once per identity and read until the module saves a session, not every tick.
  const refusedKey = quietKey(read.identity, line);
  const refused = fault?.cause === 'identity-refused' || REFUSED_STATUS.includes(status ?? 0);
  if (refused && quiet.has(refusedKey)) {
    return value;
  }
  if (refused) {
    quiet.add(refusedKey);
  }
  parts.log.info(
    {
      localModule: parts.name,
      outcome,
      ...(status === null ? {} : { status }),
      ...(fault === undefined ? {} : { cause: fault.cause }),
    },
    line,
  );
  return value;
};

/** R3: a store that cannot be read is never "not the same". The error holds neither value. */
const sameAsOwn = async (parts: LocalModuleHostParts, value: string): Promise<boolean> => {
  const own = await parts.ownSession().catch(() => ({ ok: false, error: 'unreadable' }) as const);
  if (own.ok) {
    return own.value === value;
  }
  if (own.error === 'unreadable') {
    throw new Error('own session unreadable');
  }
  return false;
};

const sessionStoreIn =
  (parts: LocalModuleHostParts, quiet: Set<string>): LocalModuleHost['sessionStore'] =>
  (dir) => {
    if (!PLAIN_FOLDER.test(dir)) {
      throw new Error('sessionStore takes one plain sub-folder name');
    }
    const path = join(parts.dataDir, dir);
    const store = createSessionStore({ dir: path, dpapi: parts.dpapi });
    return {
      source: store.source,
      save: async (value) => {
        const made = await createFsAdapter()
          .makeDir(path)
          .then(
            () => true,
            () => false,
          );
        const saved = made ? await store.save(value) : null;
        // S27 R11c: a saved session is the new credential of the identity its folder names, and of no other: another
        // identity's refused cookie is not offered again from its address (GGG restricts one that sends many 401s).
        if (saved?.ok === true && parts.holds(dir)) {
          for (const key of [...quiet].filter((one) => one.startsWith(quietKey(dir, '')))) {
            quiet.delete(key);
          }
          parts.bank()?.reopen((identity) => identity === dir);
        }
        return saved ?? { ok: false, error: { rule: 'write' } };
      },
    };
  };

// A caught message may quote what the module handed: a timer that throws is named, its message dropped.
const guardedTimer =
  (parts: LocalModuleHostParts): LocalModuleHost['setTimer'] =>
  (ms, fn) =>
    parts.clock.setTimer(ms, () => {
      try {
        fn();
      } catch {
        parts.log.warn({ localModule: parts.name }, 'local-module.timer-threw');
      }
    });

/** R3: exactly these members, frozen. */
export const createLocalModuleHost = (parts: LocalModuleHostParts): LocalModuleHost => {
  const localModule = parts.name;
  const quiet = new Set<string>();
  return Object.freeze({
    dataDir: parts.dataDir,
    version: parts.version,
    now: parts.clock.monoMs,
    setTimer: guardedTimer(parts),
    log: Object.freeze({
      info: (fields: Readonly<Record<string, unknown>>) => {
        parts.log.info({ ...fields, localModule }, 'local-module');
      },
      warn: (fields: Readonly<Record<string, unknown>>) => {
        parts.log.warn({ ...fields, localModule }, 'local-module');
      },
    }),
    dpapi: parts.dpapi,
    sessionStore: sessionStoreIn(parts, quiet),
    sameAsOwnSession: async (value: string) => sameAsOwn(parts, value),
    ownTransport: ({ identity, session, contact, http }: OwnTransportInput) =>
      parts.ownTransport({ identity, session, contact, http, version: parts.version }),
    ownAccount: parts.ownAccount,
    probeExit: async (identity: string) =>
      valueOn(parts, { identity, spec: ipRead }, { line: 'local-module.probe', quiet }),
    accountOf: async (identity: string) =>
      parts.holds(identity)
        ? valueOn(
            parts,
            { identity, spec: accountSpec(parts.accountOfPage) },
            { line: ACCOUNT_LINE, quiet },
          )
        : null,
    accountRefused: (identity: string) => quiet.has(quietKey(identity, ACCOUNT_LINE)),
    bank: Object.freeze({
      estimate: (...args: Parameters<Bank['estimate']>) => parts.bank()?.estimate(...args) ?? null,
      statusOf: (identity: string) => parts.bank()?.statusOf(identity) ?? null,
    }),
  });
};
