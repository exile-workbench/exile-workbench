// Test code only: the local module host's rig (a fake clock, log and DPAPI over createLocalModuleHost) and a fake bank over
// fake transports, shared by the host's tests.
import type {
  BankRequest,
  Dpapi,
  Grant,
  ObserveInput,
  TradeTransport,
  TransportRequest,
} from '@exile-workbench/trade';
import { accountOf } from '../modules/trade/index.ts';
import {
  createLocalModuleHost,
  type AttachedBank,
  type LocalModuleHostParts,
} from './plugin-host.ts';

const TRACE = 'fl=1\nh=example\nip=192.0.2.7\nts=1\n';
export const fakeDpapi = (): Dpapi => ({
  protect: (plain) => plain.toReversed(),
  unprotect: (blob) => blob.toReversed(),
});

type Line = { readonly line: string; readonly fields: Readonly<Record<string, unknown>> };

export const rigOf = (extra: Partial<LocalModuleHostParts> = {}) => {
  const lines: Line[] = [];
  const timers: { readonly ms: number; readonly fn: () => void }[] = [];
  const write = (fields: Readonly<Record<string, unknown>>, line: string): void => {
    lines.push({ line, fields });
  };
  const host = createLocalModuleHost({
    name: 'fixture-module',
    dataDir: 'C:\\ew-test\\local\\fixture-module',
    version: '0.1.0',
    clock: {
      monoMs: () => 7,
      setTimer: (ms, fn) => {
        const timer = { ms, fn };
        timers.push(timer);
        return () => {
          timers.splice(timers.indexOf(timer), 1);
        };
      },
    },
    log: { info: write, warn: write },
    dpapi: fakeDpapi(),
    ownSession: async () => Promise.resolve({ ok: false, error: 'missing' }),
    ownTransport: () => {
      throw new Error('no own transport here');
    },
    ownAccount: () => 'home#1',
    bank: () => null,
    holds: (identity) => identity === 'a-1',
    accountOfPage: accountOf,
    stopping: new AbortController().signal,
    ...extra,
  });
  return { host, lines, timers };
};

/** A bank of grants and observes over fake transports, each answering `body`. */
export const bankOf = (o: {
  readonly body?: string;
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly grant?: Grant;
  readonly send?: TradeTransport['send'];
}) => {
  const asked: BankRequest[] = [];
  const observed: ObserveInput[] = [];
  const reopened: string[] = [];
  const sent: (TransportRequest & { readonly identity: string })[] = [];
  const transportOf = (id: string, exit: 'direct' | 'proxied'): TradeTransport => ({
    identity: { id, account: 'x#1', exit },
    send: async (req, signal) => {
      sent.push({ ...req, identity: id });
      return o.send === undefined
        ? Promise.resolve({
            ok: true,
            value: {
              status: o.status ?? 200,
              headers: o.headers ?? {},
              body: new TextEncoder().encode(o.body ?? TRACE),
            },
          })
        : o.send(req, signal);
    },
  });
  const transports = new Map([
    ['own', transportOf('own', 'direct')],
    ['a-1', transportOf('a-1', 'proxied')],
  ]);
  const bank: AttachedBank = {
    acquire: async (req) => {
      asked.push(req);
      return Promise.resolve(o.grant ?? { kind: 'granted' });
    },
    observe: (input) => {
      observed.push(input);
      return { observed: true, burned: 0 };
    },
    estimate: () => 12,
    statusOf: () => null,
    transportOf: (id) => transports.get(id) ?? null,
    reopen: (held) => {
      reopened.push(...[...transports.keys()].filter(held));
    },
  };
  return { bank, asked, observed, sent, reopened };
};
