// @layer module. S27 R3, R11a / AC15, AC16: the host a local module is handed, over a temp folder, a fake DPAPI, a fake bank and guarded fake transports.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readFixture } from '@exile-workbench/config/testing';
import {
  createSessionStore,
  SEND_ABORT,
  type LocalModuleHost,
  type TradeTransport,
} from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tempFolders } from './plugins.testkit.ts';
import type { LocalModuleHostParts } from './plugin-host.ts';
import { bankOf, fakeDpapi, rigOf } from './plugin-host.testing.ts';

const OWN_VALUE = 'own0session0value';
const OTHER_VALUE = 'other0session0value';
const PROBE_TIMEOUT_MS = 10_000;
const PAGE = readFixture('apps/daemon/src/modules/trade/fixtures/my-account.html');
const ACCOUNT = 'Exile#1234';

describe('host', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('sameAsOwnSession answers true for the own stored value and false for another, and no log line, error or answer holds either', async () => {
    const dir = await temp.make();
    const own = createSessionStore({ dir, dpapi: fakeDpapi() });
    expect((await own.save(OWN_VALUE)).ok).toBe(true);
    const rig = rigOf({ ownSession: own.source });
    const answers = [
      await rig.host.sameAsOwnSession(OWN_VALUE),
      await rig.host.sameAsOwnSession(OTHER_VALUE),
      await rig.host.sameAsOwnSession(''),
    ];
    expect(answers).toEqual([true, false, false]);
    expect(await rigOf().host.sameAsOwnSession(OWN_VALUE)).toBe(false);

    const said = JSON.stringify([rig.lines, answers, rig.host]);
    expect(said).not.toContain(OWN_VALUE);
    expect(said).not.toContain(OTHER_VALUE);
  });

  it('sameAsOwnSession rejects with one fixed text while the own store cannot be read, and the text and the log hold no value', async () => {
    const unreadable: LocalModuleHostParts['ownSession'][] = [
      async () => Promise.resolve({ ok: false, error: 'unreadable' }),
      async () => Promise.reject(new Error(OWN_VALUE)),
    ];
    for (const ownSession of unreadable) {
      const rig = rigOf({ ownSession });
      const said = await rig.host.sameAsOwnSession(OTHER_VALUE).then(
        () => null,
        (error: unknown) => error,
      );
      expect(said).toEqual(new Error('own session unreadable'));
      expect(rig.lines).toEqual([]);
    }
  });

  it('holds exactly the members of R3, its log lines carry the module name, and its bank reads and probe answer null before the bank registered', async () => {
    const rig = rigOf();
    expect(new Set(Object.keys(rig.host))).toEqual(
      new Set([
        'accountOf',
        'accountRefused',
        'bank',
        'dataDir',
        'dpapi',
        'log',
        'now',
        'ownAccount',
        'ownTransport',
        'probeExit',
        'sameAsOwnSession',
        'sessionStore',
        'setTimer',
        'version',
      ]),
    );
    expect(Object.isFrozen(rig.host)).toBe(true);
    rig.host.log.info({ event: 'up', localModule: 'another' });
    expect(rig.lines).toEqual([
      { line: 'local-module', fields: { event: 'up', localModule: 'fixture-module' } },
    ]);
    expect(rig.host.bank.estimate('a-1', 'search', 'click')).toBeNull();
    expect(rig.host.bank.statusOf('own')).toBeNull();
    expect(await rig.host.probeExit('a-1')).toBeNull();
    expect(await rig.host.accountOf('a-1')).toBeNull();
    expect([rig.host.now(), rig.host.ownAccount()]).toEqual([7, 'home#1']);
  });

  it('a session store is one plain sub-folder of its own folder and any other dir throws', async () => {
    const dataDir = await temp.make();
    const { host } = rigOf({ dataDir });
    const store = host.sessionStore('one');
    expect((await store.save(OTHER_VALUE)).ok).toBe(true);
    expect(await store.source()).toEqual({ ok: true, value: OTHER_VALUE });
    expect(await readdir(join(dataDir, 'one'))).toEqual(['poesessid.dpapi']);
    for (const dir of ['', '.', '..', 'a/b', 'a\\b', '..\\x', 'C:', 'C:\\x', '\\\\h\\s', 'a:b']) {
      expect(() => host.sessionStore(dir), dir).toThrow('one plain sub-folder');
    }
  });

  it("the own transport factory takes the module's parts and the daemon's version, and a timer that throws is a warn line without its message", () => {
    const made: unknown[] = [];
    const transport: TradeTransport = {
      identity: { id: 'a-1', account: 'x#1', exit: 'proxied' },
      send: async () => Promise.reject(new Error('never sent')),
    };
    const rig = rigOf({
      ownTransport: (o) => {
        made.push(o);
        return transport;
      },
    });
    const input: Parameters<LocalModuleHost['ownTransport']>[0] = {
      identity: transport.identity,
      session: async () => Promise.resolve({ ok: false, error: 'missing' }),
      contact: 'user@example.com',
      http: async () => Promise.reject(new Error('no network in tests')),
    };
    expect(rig.host.ownTransport(input)).toBe(transport);
    expect(made).toEqual([{ ...input, version: '0.1.0' }]);

    rig.host.setTimer(5, () => {
      throw new Error(OWN_VALUE);
    });
    rig.timers[0]?.fn();
    expect(rig.lines).toEqual([
      { line: 'local-module.timer-threw', fields: { localModule: 'fixture-module' } },
    ]);
  });
});

describe('host probeExit', () => {
  it('a-1 answers 192.0.2.7 after one cdn grant on a-1, a body without ip= is null, and no archive line is written', async () => {
    const ok = bankOf({});
    const rig = rigOf({ bank: () => ok.bank });
    expect(await rig.host.probeExit('a-1')).toBe('192.0.2.7');
    expect(ok.asked).toEqual([
      { identity: 'a-1', family: 'cdn', priority: 'background', origin: 'local-module-probe' },
    ]);
    expect(ok.sent).toEqual([
      { identity: 'a-1', method: 'GET', path: '/cdn-cgi/trace', body: null },
    ]);
    expect(ok.observed).toEqual([{ ...ok.asked[0], spender: 'own', status: 200, headers: {} }]);
    // The host holds no archive: its one line is the outcome, the address nowhere.
    expect(rig.lines).toEqual([
      { line: 'local-module.probe', fields: { localModule: 'fixture-module', outcome: 'ok' } },
    ]);
    expect(rig.timers).toEqual([]);
    expect(rig.host.bank.estimate('a-1', 'cdn', 'background')).toBe(12);

    const bodiless = bankOf({ body: 'fl=1\nvip=192.0.2.9\n' });
    expect(await rigOf({ bank: () => bodiless.bank }).host.probeExit('a-1')).toBeNull();
  });

  it('a refused grant sends nothing, and an unknown identity, a failed send, one that throws and one past 10000 ms each answer null with at most one observe', async () => {
    const gated = bankOf({ grant: { kind: 'refused', reason: 'gated', retryAfterMs: 5 } });
    expect(await rigOf({ bank: () => gated.bank }).host.probeExit('a-1')).toBeNull();
    expect([gated.sent, gated.observed]).toEqual([[], []]);

    const unknown = bankOf({});
    expect(await rigOf({ bank: () => unknown.bank }).host.probeExit('a-9')).toBeNull();
    expect(unknown.asked).toEqual([]);

    const throwing = bankOf({
      send: () => {
        throw new Error(OWN_VALUE);
      },
    });
    const thrown = rigOf({ bank: () => throwing.bank });
    expect(await thrown.host.probeExit('a-1')).toBeNull();
    expect(throwing.observed.map((o) => o.status)).toEqual([null]);
    expect(JSON.stringify(thrown.lines)).not.toContain(OWN_VALUE);

    const aborted: { signal: AbortSignal | null } = { signal: null };
    const silent = bankOf({
      send: async (_req, signal) => {
        aborted.signal = signal;
        return new Promise<never>(() => undefined);
      },
    });
    const rig = rigOf({ bank: () => silent.bank });
    const pending = rig.host.probeExit('a-1');
    await vi.waitFor(() => {
      expect(silent.sent).toHaveLength(1);
    });
    expect(rig.timers.map((t) => t.ms)).toEqual([PROBE_TIMEOUT_MS]);
    rig.timers[0]?.fn();
    expect(await pending).toBeNull();
    expect(aborted.signal?.aborted).toBe(true);
    expect(silent.observed.map((o) => o.status)).toEqual([null]);
  });
});

const thrown = (): never => {
  throw new Error(ACCOUNT);
};

describe('host accountOf', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('a-1 answers the account its page names after one trade-data grant on a-1, with one observe, and no log line holds it', async () => {
    const ok = bankOf({ body: PAGE });
    const rig = rigOf({ bank: () => ok.bank });
    expect(await rig.host.accountOf('a-1')).toBe(ACCOUNT);
    expect(ok.asked).toEqual([
      {
        identity: 'a-1',
        family: 'trade-data',
        priority: 'background',
        origin: 'local-module-account',
      },
    ]);
    expect(ok.sent).toEqual([{ identity: 'a-1', method: 'GET', path: '/my-account', body: null }]);
    expect(ok.observed).toEqual([{ ...ok.asked[0], spender: 'own', status: 200, headers: {} }]);
    expect(rig.lines).toEqual([
      { line: 'local-module.account', fields: { localModule: 'fixture-module', outcome: 'ok' } },
    ]);
    expect(rig.timers).toEqual([]);
  });

  it('a credential the bank refused (S2 R35) is logged once per identity and read until the module saves a session, which reopens its identities in the bank', async () => {
    const grant = { kind: 'refused', reason: 'identity-refused', retryAfterMs: 1 } as const;
    const closed = bankOf({ body: PAGE, grant });
    const rig = rigOf({ bank: () => closed.bank, dataDir: await temp.make() });
    expect([await rig.host.accountOf('a-1'), await rig.host.accountOf('a-1')]).toEqual([
      null,
      null,
    ]);
    expect(rig.lines.map((l) => l.fields['cause'])).toEqual(['identity-refused']);
    expect([
      closed.reopened,
      rig.host.accountRefused('a-1'),
      rig.host.accountRefused('own'),
    ]).toEqual([[], true, false]);
    expect((await rig.host.sessionStore('one').save(OTHER_VALUE)).ok).toBe(true);
    expect([closed.reopened, rig.host.accountRefused('a-1')]).toEqual([[], true]);
    expect((await rig.host.sessionStore('a-1').save(OTHER_VALUE)).ok).toBe(true);
    expect([closed.reopened, rig.host.accountRefused('a-1')]).toEqual([['a-1'], false]);
    expect(await rig.host.accountOf('a-1')).toBeNull();
    expect(rig.lines).toHaveLength(2);
  });
  it('own and an identity of another module answer null with nothing asked', async () => {
    const ok = bankOf({ body: PAGE });
    const rig = rigOf({ bank: () => ok.bank });
    expect([await rig.host.accountOf('own'), await rig.host.accountOf('a-2')]).toEqual([
      null,
      null,
    ]);
    expect([ok.asked, ok.sent]).toEqual([[], []]);
  });

  it.each<readonly [string, Parameters<typeof bankOf>[0], string]>([
    [
      'a refused grant',
      { body: PAGE, grant: { kind: 'refused', reason: 'gated', retryAfterMs: 5 } },
      'refused',
    ],
    ['a redirect', { body: PAGE, status: 302 }, 'failed'],
    ['a challenge', { body: PAGE, headers: { 'cf-mitigated': 'challenge' } }, 'failed'],
    ['a page with no profile link', { body: '<html></html>' }, 'no-account'],
    [
      'a page that is not UTF-8 text',
      {
        send: async () =>
          Promise.resolve({
            ok: true,
            value: { status: 200, headers: {}, body: new Uint8Array([0xff, 0xfe]) },
          }),
      },
      'failed',
    ],
    ['a transport that throws', { send: thrown }, 'failed'],
  ])(
    '%s answers null, and its log line holds the outcome and no account',
    async (_name, options, outcome) => {
      const faulty = bankOf(options);
      const rig = rigOf({ bank: () => faulty.bank });
      expect(await rig.host.accountOf('a-1')).toBeNull();
      expect(rig.lines.map((l) => l.fields['outcome'])).toEqual([outcome]);
      expect(JSON.stringify(rig.lines)).not.toContain(ACCOUNT);
    },
  );

  it('a stop of the reads aborts one in flight with the stopped reason, and a later one sends nothing', async () => {
    const stopping = new AbortController();
    const held = Promise.withResolvers<AbortSignal>();
    const silent = bankOf({
      send: async (_req, signal) => {
        held.resolve(signal);
        return new Promise<never>(() => undefined);
      },
    });
    const rig = rigOf({ bank: () => silent.bank, stopping: stopping.signal });
    const pending = rig.host.accountOf('a-1');
    const signal = await held.promise;
    stopping.abort(SEND_ABORT.stopped);
    expect(await pending).toBeNull();
    expect(signal.reason).toBe(SEND_ABORT.stopped);
    expect(await rig.host.accountOf('a-1')).toBeNull();
    expect(await rig.host.probeExit('a-1')).toBeNull();
    expect(silent.sent).toHaveLength(1);
  });

  it('a page parser that throws answers null', async () => {
    const parsing = rigOf({ bank: () => bankOf({ body: PAGE }).bank, accountOfPage: thrown });
    expect(await parsing.host.accountOf('a-1')).toBeNull();
  });
});
