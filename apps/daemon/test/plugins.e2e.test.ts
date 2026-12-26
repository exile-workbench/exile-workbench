// @layer e2e. S48 R1, R2, R4, R11 with S27's kept R6-R8, R13, R15: the composed daemon with a plugin folder in its temp data folder, enabled in settings.json, imported through the spy importer.
// eslint-disable-next-line no-restricted-imports -- the test writes and reads its own temp data folders
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BankIdentitiesAnswerSchema,
  parseJson,
  StatusSchema,
  type BankIdentitiesAnswer,
  type Status,
} from '@exile-workbench/contracts';
import type { PluginDefinition } from '@exile-workbench/plugin-api';
import type { LocalModuleHost, TransportIdentity } from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTACT, localDaemons, type LocalDaemon } from './local-daemon.ts';

// In-process daemon starts and stops over fresh stores, under gate load.
const TEST_TIMEOUT_MS = 40_000;
const A1: TransportIdentity = { id: 'a-1', account: 'x#1', exit: 'proxied' } as const;
const A2: TransportIdentity = { id: 'a-2', account: 'y#2', exit: 'proxied' } as const;
const NAME = 'fixture-plugin';
const BROKEN = 'broken-plugin';
const LOCAL_AGENT = 'ExileWorkbench/0.0.0 (contact: other@example.com)';
const LEAGUE = 'Rise of the Abyssal';
const QUERY = '{"query":{"status":{"option":"securable"},"stats":[]},"sort":{"price":"asc"}}';
const NO_HTTP = async (): Promise<Response> => Promise.reject(new Error('no network in tests'));

/** A plugin of two transports: what it was sent, its host and its stop. */
const fixtureModule = (
  o: { readonly onStop?: () => void; readonly choose?: readonly string[] } = {},
) => {
  const sent: string[] = [];
  const hosts: LocalModuleHost[] = [];
  const chosen = o.choose;
  const plugin: PluginDefinition<unknown> = {
    name: NAME,
    transports: async (host) => {
      hosts.push(host);
      return Promise.resolve({
        transports: [A1, A2].map((identity) => ({
          identity,
          userAgent: LOCAL_AGENT,
          send: async (req) => {
            sent.push(`${identity.id} ${req.path}`);
            return Promise.resolve({
              ok: true,
              value: {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'X-Rate-Limit-Rules': 'Account',
                  'X-Rate-Limit-Account': '30:60:60',
                  'X-Rate-Limit-Account-State': '1:60:0',
                },
                body: new TextEncoder().encode('{"id":"q1","result":[],"total":0}'),
              },
            });
          },
        })),
        policy: () => 'allow',
        ...(chosen === undefined ? {} : { chooser: () => chosen }),
        stop: async () => {
          o.onStop?.();
          return Promise.resolve();
        },
      });
    },
  };
  const importModule = vi.fn(async (url: string) =>
    url.endsWith(`/${BROKEN}/index.mjs`)
      ? Promise.reject(new Error('broken'))
      : Promise.resolve({ default: plugin }),
  );
  return { sent, hosts, importModule };
};

/** The plugin folders, each with its manifest; settings.json enables them through `enabledFor`. */
const plantPlugins = async (dataDir: string, names: readonly string[] = [NAME]): Promise<void> => {
  for (const name of names) {
    const dir = join(dataDir, 'plugins', name);
    await mkdir(dir, { recursive: true });
    const manifest = { name, version: '1.0.0', api: 1, entry: 'index.mjs' };
    await writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest));
  }
};

const enabledFor = (names: readonly string[] = [NAME]) => ({
  plugins: { enabled: Object.fromEntries(names.map((name) => [name, { version: '1.0.0' }])) },
});

const identitiesOf = async (daemon: LocalDaemon): Promise<BankIdentitiesAnswer> => {
  const answer = await daemon.call('GET', '/bank/identities');
  const parsed = parseJson(answer.text, BankIdentitiesAnswerSchema, 'BankIdentitiesAnswer');
  if (!parsed.ok) {
    throw new Error(`GET /bank/identities answered ${String(answer.status)}`);
  }
  return parsed.value;
};

const statusOf = async (daemon: LocalDaemon): Promise<{ status: Status; text: string }> => {
  const { text } = await daemon.call('GET', '/status');
  const parsed = parseJson(text, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error('GET /status is not the strict shape');
  }
  return { status: parsed.value, text };
};

const idsOf = (answer: BankIdentitiesAnswer): readonly unknown[] =>
  answer.identities.map((i) => [i.id, i.module]);

describe('plugins composed', () => {
  const daemons = localDaemons();
  afterEach(daemons.clean);

  it(
    'with no plugins folder the spy importer records no call, status plugins are all zero and no localModules member and GET /bank/identities lists only own',
    async () => {
      const fixture = fixtureModule();
      const dataDir = await daemons.folder({ trade: { contact: CONTACT } });
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: fixture.importModule },
      });

      const { status } = await statusOf(daemon);
      const answer = await identitiesOf(daemon);
      expect(await daemon.stop()).toBe(0);

      expect(fixture.importModule).not.toHaveBeenCalled();
      expect(answer.modules).toEqual([]);
      expect(idsOf(answer)).toEqual([['own', null]]);
      expect(Object.hasOwn(status, 'localModules')).toBe(false);
      expect(status.plugins).toEqual({ ready: 0, failed: 0, off: 0, identities: 0 });
      await expect(access(join(dataDir, 'plugin-data'))).rejects.toThrow('ENOENT');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an enabled fixture plugin with a-1 and a-2 gives the bank own a-1 a-2 in order with their own search limiters and ceilings and status reads ready 1 identities 2 with no module name',
    async () => {
      const fixture = fixtureModule({ choose: ['a-1'] });
      const dataDir = await daemons.folder({
        trade: { contact: CONTACT },
        bank: { background: { enabled: true } },
        ...enabledFor(),
      });
      await plantPlugins(dataDir);
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: fixture.importModule },
      });
      const host = fixture.hosts[0];
      const { peers } = daemon.ctx;

      const { status, text } = await statusOf(daemon);
      expect(status.plugins).toEqual({ ready: 1, failed: 0, off: 0, identities: 2 });
      expect(text).not.toContain(NAME);
      const answer = await identitiesOf(daemon);
      expect(answer.modules).toEqual([{ name: NAME, state: 'ready', error: null, identities: 2 }]);
      expect(idsOf(answer)).toEqual([
        ['own', null],
        ['a-1', NAME],
        ['a-2', NAME],
      ]);

      // Each identity's own search limiter: a-2's window is full, the others' estimate is untouched.
      const free = host?.bank.estimate('own', 'search', 'click');
      peers.bankObserve?.({
        identity: 'a-2',
        family: 'search',
        spender: 'own',
        origin: 'test',
        priority: 'click',
        status: 200,
        headers: {
          'X-Rate-Limit-Rules': 'Account',
          'X-Rate-Limit-Account': '3:5:60',
          'X-Rate-Limit-Account-State': '3:5:0',
        },
      });
      expect(host?.bank.estimate('a-2', 'search', 'click')).toBeGreaterThan(free ?? 0);
      expect(host?.bank.estimate('a-1', 'search', 'click')).toBe(free);
      expect(host?.bank.estimate('own', 'search', 'click')).toBe(free);
      // Each its own background ceiling: own's grant leaves the others' count.
      const granted = await peers.bankAcquire?.(
        { identity: 'own', family: 'search', priority: 'background', origin: 'test' },
        new AbortController().signal,
      );
      expect(granted).toEqual({ kind: 'granted' });
      expect(
        ['own', 'a-1', 'a-2'].map((id) => peers.bankStatusOf?.(id)?.backgroundSearches.used),
      ).toEqual([1, 0, 0]);

      expect(daemon.ctx.trade.transports.map((t) => t.userAgent)).toEqual([
        `ExileWorkbench/0.0.0 (contact: ${CONTACT})`,
        LOCAL_AGENT,
        LOCAL_AGENT,
      ]);
      // R15, R17: the client's search went where the chooser named, with no cookie stored at home.
      const searched = await peers.trade2?.search({
        league: LEAGUE,
        body: QUERY,
        priority: 'click',
        origin: 'test',
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      });
      expect(searched).toMatchObject({ ok: true });
      expect(fixture.sent.filter((line) => line.includes('/search/'))).toHaveLength(1);
      expect(fixture.sent[0]).toMatch(/^a-1 /);
      // EE2 paces the own identity: a-1's rate headers never reach it.
      expect(peers.tradeRateHeaders?.('search')).toEqual({});
      expect(await daemon.stop()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "with no contact an enabled plugin's row reads off no own transport and no plugin transport joins",
    async () => {
      const fixture = fixtureModule();
      const dataDir = await daemons.folder(enabledFor([BROKEN, NAME]));
      await plantPlugins(dataDir, [BROKEN, NAME]);
      const daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: fixture.importModule },
      });

      const answer = await identitiesOf(daemon);
      const { status } = await statusOf(daemon);
      expect(await daemon.stop()).toBe(0);

      expect(answer.modules).toEqual([
        // A failed plugin keeps its rule.
        { name: BROKEN, state: 'failed', error: 'import', identities: 0 },
        { name: NAME, state: 'off', error: 'no own transport', identities: 0 },
      ]);
      expect(idsOf(answer)).toEqual([['own', null]]);
      expect(status.plugins).toEqual({ ready: 1, failed: 1, off: 0, identities: 0 });
      expect(daemon.ctx.trade.transports).toEqual([]);
      // Nothing of it can join, so it was never started.
      expect(fixture.hosts).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "at stop every daemon module's stop and the bank save run before the plugin transports' stop and the store closes after it",
    async () => {
      const events: string[] = [];
      const held: { daemon: LocalDaemon | null } = { daemon: null };
      // The bank saved, and its store is open: the row reads.
      const saved = (): string => {
        const row = held.daemon?.ctx.store.meta.get('bank_snapshot:a-1');
        return row?.ok === true && row.value !== null ? 'bank saved' : 'bank not saved';
      };
      const fixture = fixtureModule({
        onStop: () => {
          events.push(`local stop, ${saved()}`);
        },
      });
      const dataDir = await daemons.folder({ trade: { contact: CONTACT }, ...enabledFor() });
      await plantPlugins(dataDir);
      held.daemon = await daemons.start({
        dataDir,
        http: NO_HTTP,
        plugins: { importModule: fixture.importModule },
        onModuleStop: () => {
          events.push(`module stop, ${saved()}`);
        },
      });
      expect(await held.daemon.stop()).toBe(0);

      expect(events).toEqual(['module stop, bank not saved', 'local stop, bank saved']);
      // The store closed after it: the same read no longer reaches a store.
      expect(() => {
        const row = held.daemon?.ctx.store.meta.get('bank_snapshot:a-1');
        if (row?.ok === false) {
          throw new Error('the store refused the read');
        }
      }).toThrow();
    },
    TEST_TIMEOUT_MS,
  );
});
