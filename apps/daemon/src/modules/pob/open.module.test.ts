// @layer module. S48 R29, R30 / AC24, AC25: the module opened as in production over planted checkouts, its engine played: a `load` of a character reaches the peer `loadedBuild` and the store.
import { join } from 'node:path';
import { createPob, type Pob } from '@exile-workbench/pob';
import { POB_PLACE_FILE } from '@exile-workbench/pob/build';
import { bench, twoSetsWorld, xmlOf } from '@exile-workbench/pob/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAdapter } from '../../adapters/fs.ts';
import { defineModule } from '../../define-module.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { plantFile, tempFolders } from '../../start/plugins.testkit.ts';
import { pobDefinition } from './index.ts';

const REFERENCE = join(import.meta.dirname, '../../../../../packages/pob/src/engine/lua/reference');

/** A folder as the build leaves it: the place file, the reference builds and two checkouts of PoB on their commit. */
const plantBin = async (binDir: string): Promise<void> => {
  const files = createFsAdapter();
  for (const file of ['poe1.json', 'poe1.xml', 'poe2.json', 'poe2.xml']) {
    const text = new TextDecoder().decode(await files.readBytes(join(REFERENCE, file)));
    await plantFile(binDir, join('lua', 'reference', file), text);
  }
  const games = [
    ['poe1', '1'.repeat(40), '3_0', '3_25'],
    ['poe2', '2'.repeat(40), '0_1', '1_0'],
  ] as const;
  for (const [game, commit, target, tree] of games) {
    const own = {
      'runtime/lua51.dll': 'MZ',
      'src/GameVersions.lua': `liveTargetVersion = "${target}"\ntreeVersionList = { "${tree}" }\n`,
      'manifest.xml': '<?xml version="1.0"?><PoBVersion><Version number="0.25.0" /></PoBVersion>',
      '.git/HEAD': commit,
    } as const;
    for (const [path, text] of Object.entries(own)) {
      await plantFile(binDir, join(game, path), text);
    }
  }
  const place = games.map(([game, commit]) => [game, { dir: join(binDir, game), commit }] as const);
  await plantFile(binDir, POB_PLACE_FILE, JSON.stringify(Object.fromEntries(place)));
};

/** PoB's engine and GGG's door, played. */
const playedParts = () => {
  const world = twoSetsWorld();
  const { facts, outputs } = world.state;
  const value = {
    ...{ xml: xmlOf('poe2', 'imported'), facts, outputs, writesRefused: 0 },
    ...{ placed: [], unknownGems: [], unusable: [] },
  };
  const { engines, doors } = bench({
    world,
    before: async ({ op }) => Promise.resolve(op === 'import' ? { ok: true, value } : null),
  }).deps;
  return { engines, doors, facts };
};

describe('the opened module', () => {
  const folders = tempFolders();
  afterEach(folders.clean);

  it('keeps the build of a character it loaded', async () => {
    const binDir = await folders.make();
    await plantBin(binDir);
    const { engines, doors, facts } = playedParts();
    const rows = new Map<string, string>();
    const made: Pob[] = [];
    const base = testModuleContext('pob');
    const started = await defineModule(
      pobDefinition({
        create: (deps) => {
          const pob = createPob({ ...deps, engines, doors });
          made.push(pob);
          return pob;
        },
      }),
    ).start(
      testModuleContext('pob', {
        ...{ binDir, dataDir: await folders.make() },
        store: {
          ...base.store,
          meta: {
            ...base.store.meta,
            get: (key) => ({ ok: true, value: rows.get(key) ?? null }),
            putDurable: async (key, value) => {
              rows.set(key, value);
              return Promise.resolve();
            },
          },
        },
      }),
      {},
    );
    const loaded = started.provides?.loadedBuild;
    const characters = started.provides?.loadedCharacters;
    expect([made.length, loaded?.('poe2')]).toEqual([1, null]);

    const character = { character: 'Character1', game: 'poe2' } as const;
    const answer = await made[0]?.run('load', character, new AbortController().signal);

    expect(answer).toMatchObject({ ok: true });
    expect(loaded?.('poe2')).toMatchObject({ level: facts.identity.level, league: 'Standard' });
    // R36: beside it the character by its name, with the same facts and a code that opens.
    const [own] = characters?.('poe2') ?? [];
    expect(own).toMatchObject({ name: 'Character1', build: loaded?.('poe2') });
    expect(
      await made[0]?.run('load', { code: own?.code }, new AbortController().signal),
    ).toMatchObject({ ok: true });
    expect([...rows.keys()]).toEqual(['loaded_build:poe2', 'loaded_characters:poe2']);
    await started.stop?.();
  });
});
