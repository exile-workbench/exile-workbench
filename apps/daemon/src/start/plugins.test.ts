// @layer module. S48 R1-R4, R21, AC3, AC13, AC19 and S27's kept rules (R4-R6, R18): discovery over a temp data folder, the enable check, the import, the transports against one hand-driven 2000 ms timer, and the stops.
import { join } from 'node:path';
import { SEND_ABORT, type LocalModuleHost, type TransportIdentity } from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  pluginCounts,
  pluginRowOf,
  pluginStopBoundMs,
  stopPluginTransports,
} from './plugin-rows.ts';
import {
  A1,
  A2,
  answering,
  CAUGHT,
  copyFixturePlugin,
  enabling,
  exists,
  manifestOf,
  partsOf,
  pluginOf,
  rigOf,
  tempFolders,
  turn,
  type PlantedPlugin,
} from './plugins.testkit.ts';

const BOUND_MS = 2000;
const STOP_BOUND_MS = 10_000;
const TIMEOUT_RULE = 'no answer in 2000 ms';

const planted = (...names: readonly string[]): PlantedPlugin[] =>
  names.map((name) => ({ folder: name, manifest: manifestOf(name) }));

const statesOf = (loaded: Awaited<ReturnType<Awaited<ReturnType<typeof rigOf>>['load']>>) =>
  loaded.entries.map((e) => [e.name, e.row.state(), e.row.error()]);

describe('plugins', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('a found plugin not enabled, and any plugin under --no-plugins, is never imported', async () => {
    const rig = await rigOf(temp, planted('acme', 'fixture-plugin'));
    const files = {
      acme: answering('acme', partsOf([A1])),
      'fixture-plugin': answering('fixture-plugin', partsOf([A2])),
    };

    const one = await rig.load(files, enabling(['acme']));
    expect(statesOf(one)).toEqual([
      ['acme', 'ready', null],
      ['fixture-plugin', 'off', 'not enabled'],
    ]);
    expect(rig.imported).toEqual(['acme']);

    const none = await rigOf(temp, planted('acme'));
    const off = await none.load(files, enabling(['acme'], 'no-plugins'));
    const safe = await none.load(files, enabling(['acme'], 'safe-start'));
    expect([statesOf(off), statesOf(safe)]).toEqual([
      [['acme', 'off', '--no-plugins']],
      [['acme', 'off', 'safe start']],
    ]);
    expect(none.imported).toEqual([]);
    expect(pluginCounts(off.entries)).toEqual({ ready: 0, failed: 0, off: 1, identities: 0 });
  });

  it("a repeated name and a built-in module's name fail the later folder", async () => {
    const rig = await rigOf(temp, [
      { folder: 'acme', manifest: manifestOf('acme') },
      { folder: 'acme-two', manifest: manifestOf('acme') },
      { folder: 'bank', manifest: manifestOf('bank') },
      { folder: 'other', manifest: manifestOf('acme-x') },
    ]);

    const loaded = await rig.load(
      { acme: answering('acme', partsOf([])) },
      enabling(['acme', 'bank', 'acme-x']),
    );

    expect(statesOf(loaded)).toEqual([
      ['acme', 'ready', null],
      ['acme-two', 'failed', 'name repeated'],
      ['bank', 'failed', 'name of a built-in module'],
      ['other', 'failed', 'manifest name is not the folder name'],
    ]);
    expect(rig.imported).toEqual(['acme']);
  });

  it('an enabled plugin whose version differs from the recorded one loads and its row says version changed', async () => {
    const rig = await rigOf(temp, [
      { folder: 'acme', manifest: manifestOf('acme', { version: '1.1.0' }) },
    ]);

    const loaded = await rig.load({ acme: answering('acme', partsOf([])) });

    expect(statesOf(loaded)).toEqual([['acme', 'ready', null]]);
    const row = loaded.entries[0] === undefined ? null : pluginRowOf(loaded.entries[0]);
    expect(row?.notice).toBe('version changed: 1.0.0 -> 1.1.0');
    expect(row?.dataDir.endsWith('plugin-data\\acme')).toBe(true);
  });

  it('an absent plugins folder is no row, a file in it is ignored, and a broken manifest or an api not served is a failed row never imported', async () => {
    const none = await rigOf(temp, []);
    expect((await none.load({})).entries).toEqual([]);

    const rig = await rigOf(temp, [
      { folder: 'acme', manifest: manifestOf('acme', { api: 2 }) },
      { folder: 'bad-json', manifest: '{' },
      { folder: 'extra-key', manifest: manifestOf('extra-key', { extra: 1 }) },
      { folder: 'outside', manifest: manifestOf('outside', { entry: '../x.mjs' }) },
    ]);
    const loaded = await rig.load({}, enabling(['acme', 'bad-json', 'extra-key', 'outside']));

    expect(
      loaded.entries.map((e) => [e.name, e.row.state(), (e.row.error() ?? '').split(':')[0]]),
    ).toEqual([
      ['acme', 'failed', 'api 2 not served (serves 1)'],
      ['bad-json', 'failed', 'manifest not UTF-8 JSON'],
      ['extra-key', 'failed', 'manifest'],
      ['outside', 'failed', 'manifest'],
    ]);
    expect(rig.imported).toEqual([]);
  });

  it('an id own, a repeated id, exit direct, a null account, a throwing transports and one that never answers each leave that plugin failed with its rule, no transport, and stop called once when parts arrived', async () => {
    const nine = Array.from({ length: 9 }, (_, n) => ({ ...A1, id: `a-${String(n)}` }));
    const cases: readonly (readonly [readonly unknown[], string])[] = [
      [[{ ...A1, id: 'own' }], 'identity id'],
      [[{ ...A1, id: 'A 1' }], 'identity id'],
      [[A1, A1], 'identity id repeated'],
      [[{ ...A1, exit: 'direct' }], 'identity exit'],
      [[{ ...A1, account: null }], 'identity account'],
      [[{ ...A1, exitAddress: '192.0.2.7' }], 'identity members'],
      [nine, 'more than 8 transports'],
    ];
    for (const [identities, rule] of cases) {
      const rig = await rigOf(temp, planted('bad'));
      const stop = vi.fn(async () => Promise.resolve());
      const loaded = await rig.load({ bad: answering('bad', partsOf(identities, { stop })) });
      expect(statesOf(loaded), rule).toEqual([['bad', 'failed', `transports: ${rule}`]]);
      expect(loaded.ready, rule).toEqual([]);
      expect(rig.failed(), rule).toEqual([['bad', `transports: ${rule}`]]);
      expect(stop, rule).toHaveBeenCalledTimes(1);
      expect(rig.hand.pending(), rule).toBe(0);
    }

    const throwing = await rigOf(temp, planted('bad', 'good'));
    const loaded = await throwing.load({
      bad: () =>
        pluginOf('bad', () => {
          throw new Error(CAUGHT);
        }),
      good: answering('good', partsOf([A1])),
    });
    expect(statesOf(loaded)).toEqual([
      ['bad', 'failed', 'transports: threw'],
      ['good', 'ready', null],
    ]);
    expect(JSON.stringify([throwing.lines, statesOf(loaded)])).not.toContain(CAUGHT);

    const never = await rigOf(temp, planted('never'));
    const stop = vi.fn(async () => Promise.resolve());
    const late = Promise.withResolvers<unknown>();
    const transports = vi.fn(async () => late.promise);
    const pending = never.load({ never: () => pluginOf('never', transports) });
    await vi.waitFor(() => {
      expect(transports).toHaveBeenCalledTimes(1);
    });
    never.hand.advance(BOUND_MS);
    expect(statesOf(await pending)).toEqual([['never', 'failed', TIMEOUT_RULE]]);
    late.resolve(partsOf([A1], { stop }));
    await turn();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('an entry that does not import, a default export of another shape and parts of another shape fail as their own rule', async () => {
    const rig = await rigOf(temp, planted('import', 'shape', 'name', 'parts'));
    const loaded = await rig.load({
      import: () => {
        throw new Error(CAUGHT);
      },
      shape: () => ({ default: { name: 'shape', start: () => undefined } }),
      name: answering('other', partsOf([])),
      parts: answering('parts', { ...partsOf([]), stop: 'now' }),
    });
    expect(
      loaded.entries.map((e) => [
        e.name,
        (e.row.error() ?? '').split(':')[0],
        e.row.error()?.includes(CAUGHT),
      ]),
    ).toEqual([
      ['import', 'import', false],
      ['name', 'shape', false],
      ['parts', 'transports', false],
      ['shape', 'shape', false],
    ]);
    expect(loaded.entries.find((e) => e.name === 'parts')?.row.error()).toBe('transports: stop');
  });

  it('names each plugin as its import starts, one that never answers and one of another shape included (R17)', async () => {
    const rig = await rigOf(temp, planted('one', 'two'));
    const pending = rig.load({
      one: async () => new Promise<never>(() => undefined),
      two: () => ({ default: 7 }),
    });
    await vi.waitFor(() => {
      expect(rig.imported).toEqual(['one', 'two']);
    });
    const early = [...rig.started];
    rig.hand.advance(BOUND_MS);
    await pending;

    expect(early).toEqual(['one', 'two']);
  });

  it('a plugin whose 2000 ms pass during its data folder move gets no host and no data folder', async () => {
    const rig = await rigOf(temp, planted('late'));
    const loaded = await rig.load({ late: answering('late', partsOf([])) }, undefined, {
      moveData: async () => {
        rig.hand.advance(BOUND_MS);
        return Promise.resolve({ ok: true, value: 'kept' });
      },
    });

    expect(statesOf(loaded)).toEqual([['late', 'failed', TIMEOUT_RULE]]);
    expect(await exists(join(rig.dataDir, 'plugin-data', 'late'))).toBe(false);
  });

  it('two plugins that never answer end the step after 2000 ms of fake time, not 4000', async () => {
    const rig = await rigOf(temp, planted('one', 'two'));
    const transports = vi.fn(async () => new Promise<never>(() => undefined));
    const done = { value: false };
    const pending = rig
      .load({ one: () => pluginOf('one', transports), two: () => pluginOf('two', transports) })
      .finally(() => {
        done.value = true;
      });
    await vi.waitFor(() => {
      expect(transports).toHaveBeenCalledTimes(2);
    });
    rig.hand.advance(BOUND_MS - 1);
    await turn();
    expect(done.value).toBe(false);
    rig.hand.advance(1);
    expect((await pending).entries.map((e) => e.row.error())).toEqual([TIMEOUT_RULE, TIMEOUT_RULE]);
  });

  it("through the runtime's own import, a plugin whose top-level await never settles fails at 2000 ms of fake time while a second plugin is ready", async () => {
    const rig = await rigOf(temp, planted('fixture-plugin', 'hanging-plugin'));
    for (const folder of ['fixture-plugin', 'hanging-plugin']) {
      await copyFixturePlugin(rig.dataDir, folder);
    }

    const pending = rig.load(null);
    await vi.waitFor(() => {
      expect(rig.named('local-module').map((f) => f['event'])).toEqual(['start']);
    });
    await turn();
    rig.hand.advance(BOUND_MS);
    const loaded = await pending;

    expect(statesOf(loaded)).toEqual([
      ['fixture-plugin', 'ready', null],
      ['hanging-plugin', 'failed', TIMEOUT_RULE],
    ]);
    expect(loaded.ready.flatMap((m) => m.transports.map((t) => t.identity))).toEqual([A1, A2]);
  });

  it('an identity id of an earlier plugin fails the later one, whichever answered first, and its parts are stopped once', async () => {
    const rig = await rigOf(temp, planted('one', 'three'));
    const stops: string[] = [];
    const parts = (label: string, identity: TransportIdentity) =>
      partsOf([identity], {
        stop: async () => {
          stops.push(label);
          return Promise.resolve();
        },
      });
    const first = Promise.withResolvers<unknown>();
    const pending = rig.load({
      one: async () => first.promise,
      three: answering('three', parts('three', A1)),
    });
    await turn();
    first.resolve(pluginOf('one', async () => Promise.resolve(parts('one', A1))));
    const loaded = await pending;
    expect(statesOf(loaded)).toEqual([
      ['one', 'ready', null],
      ['three', 'failed', 'transports: identity id repeated'],
    ]);
    await turn();
    expect(stops).toEqual(['three']);
  });
});

describe('pluginStopBoundMs (S7 R8, R10)', () => {
  it("the plugins' closer outlasts every plugin's own 10000 ms bound by one closer bound of 10000 ms", () => {
    expect([1, 2, 4].map(pluginStopBoundMs)).toEqual([20_000, 30_000, 50_000]);
  });
});

describe('stopPluginTransports', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it("ends a host's read in flight with the stopped reason before the first stop", async () => {
    const rig = await rigOf(temp, planted('one'));
    const hosts: LocalModuleHost[] = [];
    const held = Promise.withResolvers<AbortSignal>();
    const atStop: unknown[] = [];
    const loaded = await rig.load({
      one: () =>
        pluginOf('one', async (host) => {
          hosts.push(host);
          return Promise.resolve(
            partsOf([A1], {
              stop: async () => {
                atStop.push((await held.promise).reason);
              },
            }),
          );
        }),
    });
    loaded.attach({
      acquire: async () => Promise.resolve({ kind: 'granted' }),
      observe: () => ({ observed: true, burned: 0 }),
      estimate: () => null,
      statusOf: () => null,
      transportOf: () => ({
        identity: A1,
        send: async (_req, signal) => {
          held.resolve(signal);
          return new Promise<never>(() => undefined);
        },
      }),
      reopen: () => undefined,
    });
    const pending = hosts[0]?.accountOf('a-1');
    await held.promise;
    await stopPluginTransports(loaded, { clock: rig.hand.clock, log: rig.log });
    expect(await pending).toBeNull();
    expect(atStop).toEqual([SEND_ABORT.stopped]);
  });

  it('stops run in reverse load order once each and a stop that never settles lets the close go on after 10000 ms of fake time', async () => {
    const rig = await rigOf(temp, planted('one', 'three', 'two'));
    const stops: string[] = [];
    const stopping = (name: string, after: () => Promise<void>) =>
      answering(
        name,
        partsOf([], {
          stop: async () => {
            stops.push(name);
            await after();
          },
        }),
      );
    const loaded = await rig.load({
      one: stopping('one', async () => Promise.reject(new Error(CAUGHT))),
      two: stopping('two', async () => new Promise<never>(() => undefined)),
      three: stopping('three', async () => Promise.resolve()),
    });
    const closed = stopPluginTransports(loaded, { clock: rig.hand.clock, log: rig.log });
    await turn();
    expect(stops).toEqual(['two']);
    rig.hand.advance(STOP_BOUND_MS - 1);
    await turn();
    expect(stops).toEqual(['two']);
    rig.hand.advance(1);
    await closed;
    expect(stops).toEqual(['two', 'three', 'one']);
    expect(
      rig.named('plugin.transports-stop-failed').map((f) => [f['plugin'], f['outcome']]),
    ).toEqual([
      ['two', 'overran'],
      ['one', 'threw'],
    ]);
    expect(JSON.stringify(rig.lines)).not.toContain(CAUGHT);
    expect(rig.hand.pending()).toBe(0);
  });
});
