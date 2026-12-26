// @layer module. S48 R35, R37, R38, D-S48-22 / AC39: the registered module over a real log file: its restart, a log that is absent or busy, the place of the log, the switch.
import { join } from 'node:path';
import type { Game } from '@exile-workbench/contracts';
import type { LoadedCharacter } from '@exile-workbench/contracts/pob';
import type { InProcessSpec, JobSpec } from '@exile-workbench/workers';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAdapter } from '../../adapters/fs.ts';
import { defineModule } from '../../define-module.ts';
import { metaRows } from '../../kept-in-meta.testing.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { tempFolders } from '../../start/plugins.testkit.ts';
import { charactersDefinition } from './index.ts';

const level = (name: string, to: number): string =>
  `2026/12/19 10:00:${String(to).padStart(2, '0')} 1 a1 [INFO Client 1] : ${name} (Witch) is now level ${String(to)}\r\n`;

const OWN = {
  name: 'Character1',
  code: 'eNcode',
  baseClass: 'Witch',
  build: { class: 'Lich', mainSkill: 'Chaos Bolt', level: 40, loadedAtMs: 1000 },
} as const satisfies LoadedCharacter;

const POE2_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 2694490';

type Given = {
  /** The PoE2 install folder Windows names, null = none. */
  readonly install: string | null;
  readonly rows?: Map<string, string>;
  readonly settings?: unknown;
  readonly loaded?: readonly LoadedCharacter[];
  /** How many plugins are ready. */
  readonly ready?: number;
  /** The pob module is on. */
  readonly followed?: true;
};

/** The module as registered, with its one job ticked by hand. */
const start = async ({
  install,
  rows = new Map(),
  settings = {},
  loaded = [],
  ready = 1,
  followed,
}: Given) => {
  const real = createFsAdapter();
  const lines: string[] = [];
  const asked: string[] = [];
  const reads: number[] = [];
  const time = { monoMs: 0 };
  const plugins = { ready, failed: 0, off: 0, identities: 0 };
  const disk: { refusal: string | null } = { refusal: null };
  const specs: JobSpec[] = [];
  const base = testModuleContext('characters');
  const files: Parameters<typeof charactersDefinition>[0] = {
    fileSize: async (path) => {
      if (disk.refusal !== null) {
        throw Object.assign(new Error(`${disk.refusal}: ${path}`), { code: disk.refusal });
      }
      return real.fileSize(path);
    },
    readRange: async (path, from, length) => {
      reads.push(from);
      return real.readRange(path, from, length);
    },
    registryText: async (key, name) => {
      asked.push(`${key} ${name}`);
      return Promise.resolve(key === POE2_KEY ? install : null);
    },
  };
  const started = await defineModule(charactersDefinition(files)).start(
    testModuleContext('characters', {
      clock: { ...base.clock, monoMs: () => time.monoMs },
      logger: pino({ level: 'debug' }, { write: (text: string) => lines.push(text) }),
      daemon: { ...base.daemon, view: () => ({ ...base.daemon.view(), plugins }) },
      peers: {
        ...basePeers(),
        ...(followed === undefined ? {} : { followsPlayed: followed }),
        loadedCharacters: (game: Game) => (game === 'poe2' ? loaded : []),
      },
      jobs: {
        ...base.jobs,
        define: (spec) => {
          specs.push(spec);
          return {
            ...{ kind: 'in-process', start: () => undefined, stop: async () => Promise.resolve() },
            ...{ runNow: async () => Promise.resolve('unchanged'), cancel: () => false },
            ...{ request: () => ({ kind: 'started' }), progress: () => null },
            status: () => {
              throw new Error('not used');
            },
          };
        },
      },
      store: {
        ...base.store,
        meta: { ...base.store.meta, ...metaRows(rows).meta },
      },
    }),
    settings,
  );
  const inProcess = specs.filter((spec): spec is InProcessSpec => spec.kind !== 'child');
  return {
    ...{ lines, asked, reads, time, disk, rows, plugins },
    enabled: () => inProcess[0]?.enabled(),
    tick: async () => inProcess[0]?.tick(new AbortController().signal),
    seen: (game: Game = 'poe2') =>
      started.provides
        ?.characters?.(game)
        .map(({ name, level: at, build }) => [name, at, build?.code ?? null]),
  };
};

describe('the characters module', () => {
  const folders = tempFolders();
  afterEach(folders.clean);

  const write = async (install: string, text: string): Promise<void> => {
    await createFsAdapter().makeDir(join(install, 'logs'));
    await createFsAdapter().writeBytes(join(install, 'logs', 'Client.txt'), Buffer.from(text));
  };
  /** An install folder with its log. */
  const plant = async (text: string): Promise<string> => {
    const install = await folders.make();
    await write(install, text);
    return install;
  };

  it('answers the loaded and the seen ones, and after a restart the same, reading the new tail alone', async () => {
    const old = level('Character1', 41) + level('Other1', 12);
    const install = await plant(old);
    const first = await start({ install, loaded: [OWN] });
    expect(first.seen()).toEqual([['Character1', 40, 'eNcode']]);
    expect([await first.tick(), await first.tick()]).toEqual(['changed', 'unchanged']);
    const both = [
      ['Character1', 41, 'eNcode'],
      ['Other1', 12, null],
    ];
    expect([first.seen(), first.seen('poe1')]).toEqual([both, []]);

    const again = await start({ install, rows: first.rows, loaded: [OWN] });
    expect(again.seen()).toEqual(both);
    await write(install, old + level('Other1', 43));
    expect(await again.tick()).toBe('changed');
    expect(again.seen()?.[0]).toEqual(['Other1', 43, null]);
    // The first bytes say it is the same file, then the tail.
    expect(again.reads).toEqual([0, Buffer.byteLength(old)]);
    expect(first.lines).toEqual([]);
  });

  it('a busy log changes nothing, is warned once by its code with no path and no name, and is read at the next look', async () => {
    const install = await plant(level('Character1', 5));
    const t = await start({ install });
    await t.tick();
    t.disk.refusal = 'EBUSY';
    expect([await t.tick(), await t.tick()]).toEqual(['unchanged', 'unchanged']);
    expect(t.seen()).toEqual([['Character1', 5, null]]);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toContain('"reason":"EBUSY","msg":"characters.log-unread"');
    expect(t.lines[0]).not.toMatch(/Character1|Client\.txt/u);

    t.disk.refusal = null;
    await write(install, level('Character1', 5) + level('Character1', 6));
    expect([await t.tick(), t.seen()]).toEqual(['changed', [['Character1', 6, null]]]);
  });

  it('a log that is not there fails nothing: it is warned once, read once it is there, and its place is asked for once an hour', async () => {
    const install = await folders.make();
    const t = await start({ install });
    expect([await t.tick(), await t.tick()]).toEqual(['unchanged', 'unchanged']);
    expect(t.asked).toHaveLength(2);
    // PoE2's, whose folder Windows names. PoE1 is not installed, which is nothing to tell.
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toContain('"game":"poe2","reason":"ENOENT","msg":"characters.log-unread"');

    await write(install, level('Character1', 5));
    expect([await t.tick(), t.seen()]).toEqual(['changed', [['Character1', 5, null]]]);
    t.time.monoMs = 3_600_000;
    await t.tick();
    // PoE1's alone: PoE2's log is there.
    expect(t.asked.map((key) => key.includes('2694490'))).toEqual([false, true, false]);
  });

  it('reads nothing and asks for no place while no plugin is ready', async () => {
    const install = await plant(level('Character1', 5));
    const t = await start({ install, ready: 0 });
    expect([await t.tick(), t.asked, t.reads, [...t.rows.keys()]]).toEqual([
      'unchanged',
      [],
      [],
      [],
    ]);
    t.plugins.ready = 1;
    expect([await t.tick(), t.seen()]).toEqual(['changed', [['Character1', 5, null]]]);
  });

  it('reads the PoE2 log alone while no plugin is ready and the pob module asks who he plays', async () => {
    const install = await plant(level('Character1', 5));
    const t = await start({ install, ready: 0, followed: true });
    expect([await t.tick(), t.seen()]).toEqual(['changed', [['Character1', 5, null]]]);
    expect(t.asked).toHaveLength(1);
    expect(t.asked[0]).toContain('2694490');
  });

  it('the setting stands over the registry', async () => {
    const install = await plant(level('Character1', 5));
    const clientLog = { poe2: join(install, 'logs', 'Client.txt') };
    const t = await start({ install: null, settings: { clientLog } });
    expect([await t.tick(), t.seen()]).toEqual(['changed', [['Character1', 5, null]]]);
  });

  it('switched off it runs no job and answers the loaded ones alone', async () => {
    const install = await plant(level('Other1', 5));
    const on = await start({ install, loaded: [OWN] });
    await on.tick();
    const off = await start({
      install,
      rows: on.rows,
      loaded: [OWN],
      settings: { enabled: false },
    });
    expect([on.enabled(), off.enabled()]).toEqual([true, false]);
    expect(off.seen()).toEqual([['Character1', 40, 'eNcode']]);
  });
});
