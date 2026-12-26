// @layer unit. S27 R11a, R11b / AC16: the log line of a local module's refused or failed read, over fake transports.
import { describe, expect, it } from 'vitest';
import type { Grant, TradeTransport, TransportFailure } from '@exile-workbench/trade';
import { createLocalModuleHost, type AttachedBank } from './plugin-host.ts';

const SECRET = 'own0session0value';
const ACCOUNT = 'Exile#1234';
const PAGE = `<a href="/account/view-profile/${ACCOUNT}">${ACCOUNT}</a>`;

const answer =
  (status: number, headers: Readonly<Record<string, string>> = {}): TradeTransport['send'] =>
  async () =>
    Promise.resolve({
      ok: true,
      value: {
        status,
        headers: { ...headers, 'set-cookie': SECRET },
        body: new TextEncoder().encode(PAGE),
      },
    });

const failing =
  (cause: TransportFailure['cause'], status: number | null): TradeTransport['send'] =>
  async () =>
    Promise.resolve({
      ok: false,
      error: {
        kind: 'transport',
        cause,
        status,
        detail: `${ACCOUNT} ${SECRET}`,
        retryAfterMs: null,
        headers: { 'set-cookie': SECRET },
      },
    });

const GRANTED: Grant = { kind: 'granted' } as const;

/** The lines of one account read and one probe of `identity`, its transport answering `send`. */
const linesOf = async (o: {
  readonly send?: TradeTransport['send'];
  readonly acquire?: AttachedBank['acquire'];
  readonly identity?: string;
}): Promise<readonly Readonly<Record<string, unknown>>[]> => {
  const lines: Readonly<Record<string, unknown>>[] = [];
  const write = (fields: Readonly<Record<string, unknown>>): void => {
    lines.push(fields);
  };
  const transport: TradeTransport = {
    identity: { id: 'a-1', account: 'x#1', exit: 'proxied' },
    send: o.send ?? answer(200),
  };
  const host = createLocalModuleHost({
    name: 'fixture-module',
    dataDir: 'C:\\ew-test\\local\\fixture-module',
    version: '0.1.0',
    clock: { monoMs: () => 7, setTimer: () => () => undefined },
    log: { info: write, warn: write },
    dpapi: { protect: (plain) => plain, unprotect: (blob) => blob },
    ownSession: async () => Promise.resolve({ ok: false, error: 'missing' }),
    ownTransport: () => transport,
    ownAccount: () => 'home#1',
    bank: () => ({
      acquire: o.acquire ?? (async () => Promise.resolve(GRANTED)),
      observe: () => ({ observed: true, burned: 0 }),
      estimate: () => 12,
      statusOf: () => null,
      transportOf: (id) => (id === 'a-1' ? transport : null),
      reopen: () => undefined,
    }),
    holds: () => true,
    accountOfPage: () => ACCOUNT,
    stopping: new AbortController().signal,
  });
  const identity = o.identity ?? 'a-1';
  await host.accountOf(identity);
  await host.probeExit(identity);
  return lines;
};

describe('local module reads', () => {
  it.each<
    readonly [
      string,
      Parameters<typeof linesOf>[0],
      {
        readonly account: Readonly<Record<string, unknown>>;
        readonly probe?: Readonly<Record<string, unknown>>;
      },
    ]
  >([
    [
      'a redirect to login',
      { send: answer(302) },
      { account: { outcome: 'failed', status: 302, cause: 'http' } },
    ],
    [
      'a 401',
      { send: answer(401) },
      { account: { outcome: 'failed', status: 401, cause: 'http' } },
    ],
    // The probe reads no page: an answer that is not 200 is http to it.
    [
      'a challenge page',
      { send: answer(403, { 'content-type': 'text/html' }) },
      {
        account: { outcome: 'failed', status: 403, cause: 'challenge' },
        probe: { outcome: 'failed', status: 403, cause: 'http' },
      },
    ],
    [
      'a failure after an answer',
      { send: failing('too-large', 200) },
      { account: { outcome: 'failed', status: 200, cause: 'too-large' } },
    ],
    [
      'a failure with no answer',
      { send: failing('network', null) },
      { account: { outcome: 'failed', cause: 'network' } },
    ],
    [
      'a transport that is not ready',
      { send: failing('one-sender', null) },
      { account: { outcome: 'refused', cause: 'one-sender' } },
    ],
    [
      'a refused grant',
      {
        acquire: async () => Promise.resolve({ kind: 'refused', reason: 'gated', retryAfterMs: 5 }),
      },
      { account: { outcome: 'refused', cause: 'gated' } },
    ],
    [
      'a bank that throws',
      { acquire: async () => Promise.reject(new Error(SECRET)) },
      { account: { outcome: 'failed', cause: 'thrown' } },
    ],
    [
      'no transport',
      { identity: 'a-9' },
      { account: { outcome: 'failed', cause: 'no-transport' } },
    ],
  ])(
    '%s logs the outcome, the status and the cause of both reads and nothing else',
    async (_name, options, { account, probe = account }) => {
      expect(await linesOf(options)).toEqual([
        { localModule: 'fixture-module', ...account },
        { localModule: 'fixture-module', ...probe },
      ]);
    },
  );
});
