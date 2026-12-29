// @layer module. A plugin's transports beyond their rules, the User-Agent kept, the frozen identity, and the choosers combined.
import type { LocalModuleHost } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import {
  A1,
  A2,
  answering,
  CAUGHT,
  manifestOf,
  partsOf,
  rigOf,
  tempFolders,
} from './plugins.testkit.ts';

const planted = (...names: readonly string[]) =>
  names.map((name) => ({ folder: name, manifest: manifestOf(name) }));
import { checkedParts } from './plugin-transports.ts';

describe('plugin transports', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('a member outside the parts is refused by a rule that does not quote it', async () => {
    const rig = await rigOf(temp, planted('more'));
    const parts = { ...partsOf([A1]), caught0message: 1 };
    const loaded = await rig.load({ more: answering('more', parts) });
    expect(loaded.entries.map((e) => e.row.error())).toEqual(['transports: parts members']);
    expect(JSON.stringify(rig.lines)).not.toContain(CAUGHT);
  });

  it("a host reads the account of its own plugin's identities only", async () => {
    const rig = await rigOf(temp, planted('one', 'two'));
    const hosts = new Map<string, LocalModuleHost>();
    const taking = (name: string, identities: readonly unknown[]) => () => ({
      default: {
        name,
        transports: async (host: LocalModuleHost) => {
          hosts.set(name, host);
          return Promise.resolve(partsOf(identities));
        },
      },
    });
    const loaded = await rig.load({ one: taking('one', [A1]), two: taking('two', [A2]) });
    expect(loaded.entries.map((e) => e.row.error())).toEqual([null, null]);
    const asked: string[] = [];
    loaded.attach({
      acquire: async (req) => {
        asked.push(req.identity);
        return Promise.resolve({ kind: 'granted' });
      },
      observe: () => ({ observed: true, burned: 0 }),
      estimate: () => null,
      statusOf: () => null,
      transportOf: (id) => ({
        identity: { ...A1, id },
        send: async () =>
          Promise.resolve({
            ok: true,
            value: { status: 200, headers: {}, body: new TextEncoder().encode(id) },
          }),
      }),
      reopen: () => undefined,
    });
    const read: string[] = [];
    for (const [tag, host] of hosts) {
      for (const id of ['own', 'a-1', 'a-2', 'a-3']) {
        const account = await host.accountOf(id);
        read.push(...(account === null ? [] : [`${tag} ${account}`]));
      }
    }
    expect(new Set(read)).toEqual(new Set(['one a-1', 'two a-2']));
    expect(new Set(asked)).toEqual(new Set(['a-1', 'a-2']));
  });

  it('review C1: the one holds answers each plugin its own identities only, the host reads and the context both use it', async () => {
    const rig = await rigOf(temp, planted('one', 'two'));
    const handing = (name: string, identities: readonly unknown[]) => () => ({
      default: { name, transports: async () => Promise.resolve(partsOf(identities)) },
    });

    const loaded = await rig.load({ one: handing('one', [A1]), two: handing('two', [A2]) });

    const held = (plugin: string) =>
      ['own', 'a-1', 'a-2', 'a-3'].filter((id) => loaded.holds(plugin)(id));
    expect([held('one'), held('two'), held('absent')]).toEqual([['a-1'], ['a-2'], []]);
  });

  it("a ready transport keeps the User-Agent its module's transport names", async () => {
    const rig = await rigOf(temp, planted('agent'));
    const named = {
      identity: A1,
      userAgent: 'Local/1',
      send: async () => Promise.reject(new Error()),
    };
    const loaded = await rig.load({
      agent: answering('agent', { ...partsOf([]), transports: [named] }),
    });
    expect(loaded.ready[0]?.transports.map((t) => t.userAgent)).toEqual(['Local/1']);
  });

  it("a transport's own ready is kept and asked each time, a throw reads as not ready, and one without it has none", async () => {
    const rig = await rigOf(temp, planted('lines'));
    const state = { ready: false };
    const send = async (): Promise<never> => Promise.reject(new Error());
    const throws = (): never => {
      throw new Error(CAUGHT);
    };
    const transports = [
      { identity: A1, ready: () => state.ready, send },
      { identity: A2, ready: throws, send },
      { identity: { ...A2, id: 'a-3' }, send },
    ];
    const loaded = await rig.load({ lines: answering('lines', { ...partsOf([]), transports }) });
    const read = () => loaded.ready[0]?.transports.map((t) => t.ready?.());
    expect(read()).toEqual([false, false, undefined]);
    state.ready = true;
    expect(read()).toEqual([true, false, undefined]);
  });

  it('a checked identity stays as checked, whatever its module changes later', async () => {
    const identity = { ...A1 };
    const rig = await rigOf(temp, planted('mutable'));
    const loaded = await rig.load({ mutable: answering('mutable', partsOf([identity])) });
    Object.assign(identity, { id: 'own' });
    expect(loaded.ready[0]?.transports[0]?.identity).toEqual(A1);
  });

  it('the choosers of the ready plugins are concatenated in load order, a throw, a promise or a non-array is empty with one warn line per 60000 ms per module', async () => {
    const rig = await rigOf(temp, planted('one', 'three', 'two'));
    const throws = (): never => {
      throw new Error(CAUGHT);
    };
    const loaded = await rig.load({
      one: answering('one', partsOf([A1], { chooser: () => ['a-1'] })),
      two: answering('two', partsOf([], { chooser: throws })),
      three: answering('three', {
        ...partsOf([A2]),
        chooser: async () => Promise.reject(new Error(CAUGHT)),
      }),
    });
    const request = {
      kind: 'search',
      family: 'search',
      priority: 'click',
      origin: 'panel',
      game: 'poe2',
    } as const;
    const warned = (): readonly unknown[] =>
      rig.named('plugin.chooser-failed').map((fields) => fields['plugin']);
    expect(loaded.chooser?.(request)).toEqual(['a-1']);
    expect(loaded.chooser?.(request)).toEqual(['a-1']);
    expect(warned()).toEqual(['three', 'two']);
    rig.hand.advance(60_000);
    loaded.chooser?.(request);
    expect(warned()).toEqual(['three', 'two', 'three', 'two']);
    expect(JSON.stringify(rig.lines)).not.toContain(CAUGHT);
  });
});

describe('the checked transport', () => {
  it("ADR-0009: hands the module transport's answer on as the same object, so its unlisted sent-secret list reaches the record", async () => {
    const answer = { status: 400, headers: {}, body: new Uint8Array(0) };
    Object.defineProperty(answer, 'sentSecrets', { value: ['other0cookie9'], enumerable: false });
    const sent = { ok: true, value: answer } as const;
    const parts = {
      ...partsOf([]),
      transports: [{ identity: A1, send: async () => Promise.resolve(sent) }],
    };
    const checked = checkedParts('one', parts);
    const wrapped = checked.ok ? checked.value.transports[0] : undefined;
    const got = await wrapped?.send(
      { method: 'GET', path: '/x', body: null },
      new AbortController().signal,
    );

    expect(got?.ok === true && got.value.sentSecrets).toEqual(['other0cookie9']);
  });
});
