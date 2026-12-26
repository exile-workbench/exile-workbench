// @layer module. S48 R15, R16 / AC9: the retired local-modules list over a temp data folder, and the first enabled start's data move before the plugin's transports run.
import { join } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { createFsAdapter } from '../adapters/fs.ts';
import { moveLocalData, retireLocalModulesList } from './plugins-migration.ts';
import {
  exists,
  manifestOf,
  partsOf,
  plantFile,
  pluginOf,
  rigOf,
  tempFolders,
  A1,
} from './plugins.testkit.ts';

type Line = { readonly fields: Readonly<Record<string, unknown>>; readonly line: string };

const logOf = () => {
  const lines: Line[] = [];
  return {
    lines,
    log: {
      info: (fields: Readonly<Record<string, unknown>>, line: string) => {
        lines.push({ fields, line });
      },
    },
  };
};

describe('local modules retired', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('renames the file, logs the count only, moves local\\<name>\\ to plugin-data\\<name>\\ before transports run', async () => {
    const dataDir = await temp.make();
    const listed = ['C:\\private\\one.mjs', 'C:\\private\\two.mjs'];
    await plantFile(dataDir, 'local-modules.json', JSON.stringify({ modules: listed }));
    const { lines, log } = logOf();

    const count = await retireLocalModulesList({ dataDir, fs: createFsAdapter(), log });
    const again = await retireLocalModulesList({ dataDir, fs: createFsAdapter(), log });

    expect([count, again]).toEqual([2, null]);
    expect(await exists(join(dataDir, 'local-modules.json'))).toBe(false);
    expect(await exists(join(dataDir, 'local-modules.json.retired'))).toBe(true);
    expect(lines).toEqual([{ fields: { count: 2 }, line: 'plugins.local-modules-retired' }]);
    expect(JSON.stringify(lines)).not.toContain('private');

    const rig = await rigOf(temp, [{ folder: 'acme', manifest: manifestOf('acme') }]);
    await plantFile(rig.dataDir, join('local', 'acme', 'session.bin'), 'kept');
    const seen: boolean[] = [];
    const loaded = await rig.load({
      acme: () =>
        pluginOf('acme', async (host) => {
          seen.push(await exists(join(host.dataDir, 'session.bin')));
          return Promise.resolve(partsOf([A1]));
        }),
    });

    expect(seen).toEqual([true]);
    expect(loaded.entries.map((e) => [e.row.state(), e.row.error()])).toEqual([['ready', null]]);
    expect(await exists(join(rig.dataDir, 'local', 'acme'))).toBe(false);
  });

  it('a data folder already there is kept, and a failed move leaves both folders and names its code', async () => {
    const dataDir = await temp.make();
    await plantFile(dataDir, join('local', 'acme', 'old.bin'), 'old');
    await plantFile(dataDir, join('plugin-data', 'acme', 'new.bin'), 'new');
    await plantFile(dataDir, join('local', 'beta', 'old.bin'), 'old');
    const failing = {
      ...createFsAdapter(),
      replaceFile: async () => Promise.reject(Object.assign(new Error('cross'), { code: 'EXDEV' })),
    };

    const kept = await moveLocalData(dataDir, 'acme', createFsAdapter());
    const none = await moveLocalData(dataDir, 'gamma', createFsAdapter());
    const failed = await moveLocalData(dataDir, 'beta', failing);

    expect([kept, none, failed]).toEqual([
      { ok: true, value: 'kept' },
      { ok: true, value: 'kept' },
      { ok: false, error: 'EXDEV' },
    ]);
    expect(await exists(join(dataDir, 'local', 'acme', 'old.bin'))).toBe(true);
    expect(await exists(join(dataDir, 'local', 'beta', 'old.bin'))).toBe(true);
  });
});
