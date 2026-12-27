// @layer e2e. The built ew-vision.exe reads the fixture pictures and the rule over the real item tables gives each its recorded decision: the drawn ones always, the captures of the game where private/ holds them (ADR-0009). A PC without the English recogniser fails here naming it, never a pass.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, readFixture, spawnTracked } from '@exile-workbench/config/testing';
import { GameSchema, parseJson } from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { createNameIndex, decideScreen, panelLines, screenLines } from '@exile-workbench/vision';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ensureBackupExe } from '../../../scripts/cargo-legs.mjs';
import { loadGamesData } from '../src/start/game-data.ts';
import { outputOf } from '../src/vision-output.ts';
import { PROGRAM } from '../src/vision-program.ts';

const FIXTURES = 'packages/contracts/fixtures/vision';
const CAPTURES = 'private/fixtures/vision';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BUILD_TIMEOUT_MS = 1_800_000;
const RUN_TIMEOUT_MS = loadScaledMs(60_000);

const PicturesSchema = z.looseObject({
  pictures: z.array(
    z.looseObject({
      file: z.string(),
      game: GameSchema,
      windowHeight: z.int(),
      cursor: z.strictObject({ x: z.number(), y: z.number() }),
    }),
  ),
});
type Picture = z.infer<typeof PicturesSchema>['pictures'][number];

/** One windowless child to its end. */
const ran = async (exe: string, args: readonly string[]) =>
  new Promise<{ readonly stdout: string; readonly code: number }>((done, fail) => {
    const child = spawnTracked(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk));
    child.once('error', fail);
    child.once('close', (code) => {
      done({ stdout: Buffer.concat(out).toString('utf8'), code: code ?? -1 });
    });
  });

const picturesOf = (folder: string): readonly Picture[] => {
  const parsed = parseJson(readFixture(`${folder}/pictures.json`), PicturesSchema, 'pictures.json');
  if (!parsed.ok) {
    throw new Error(`${folder}/pictures.json does not parse`);
  }
  return parsed.value.pictures;
};

/** The captures' rows, null where private/ is absent (every worktree and every public checkout). */
const captures = ((): readonly Picture[] | null => {
  try {
    return picturesOf(CAPTURES);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
})();

/** The daemon's way from the program's output to what the player is told, names and reasons only. */
const decider = async (exe: string) => {
  const silent = { debug: () => undefined, info: () => undefined, error: () => undefined } as const;
  const { gameDataOf } = await loadGamesData(
    {
      dir: join(ROOT, 'packages', 'game-data'),
      bundleUrl: await ensureEe2CoreBundle(),
      aptBundleUrl: await ensureAptCoreBundle(),
    },
    silent,
  );
  return async (folder: string, { file, game, windowHeight: height, cursor }: Picture) => {
    const { stdout, code } = await ran(exe, ['--image', join(ROOT, folder, file)]);
    const read = outputOf(stdout, code);
    const data = gameDataOf(game);
    if (!read.ok || !data.ok) {
      return read.ok ? 'no game data' : read.reason;
    }
    const lines = screenLines(read.lines);
    const panel = panelLines(read.panel, read.height);
    const index = createNameIndex(data.value.itemNames?.() ?? []);
    const decision = decideScreen(game, { lines, panel, bands: read.bands, cursor, height }, index);
    switch (decision.kind) {
      case 'item':
        return [decision.entry.names[0]?.name, decision.base];
      case 'list':
        return decision.rows.map(({ count, match }) => [count, match?.entry.names[0]?.name]);
      case 'not-sure':
        return decision.reason;
    }
  };
};

/** A panel of the game: the one row that is no single item, then nine gems. */
const GEM_ROWS = [
  [null, undefined],
  [1, 'Rain of Blades'],
  [1, 'Runic Infusion'],
  [1, 'Runic Extraction'],
  [1, 'Fist Of Kalguur'],
  [1, 'Wardbound Minions'],
  [1, 'Voltaic Barrier'],
  [1, 'Hollow Shell'],
  [1, 'Explosive Transmutation'],
  [1, 'Animus Splinters'],
] as const;

describe('the fixture pictures (AC11)', () => {
  const state: { decide: Awaited<ReturnType<typeof decider>> | null } = { decide: null };
  beforeAll(async () => {
    const built = await ensureBackupExe({ build: true });
    expect(['FRESH', 'BUILT'], built.detail.join('\n')).toContain(built.status);
    state.decide = await decider(join(dirname(built.exe), PROGRAM));
  }, BUILD_TIMEOUT_MS);

  const decided = async (folder: string, pictures: readonly Picture[]): Promise<unknown> =>
    Object.fromEntries(
      await Promise.all(
        pictures.map(async (picture) => [picture.file, await state.decide?.(folder, picture)]),
      ),
    );

  it(
    'the drawn ones are a list of 8 counted rows and a flat picture',
    async () => {
      expect(await decided(FIXTURES, picturesOf(FIXTURES))).toEqual({
        'list-drawn.png': [
          [1, 'Ancient Rune of Dueling'],
          [2, "Artificer's Orb"],
          [1, 'Rune of Vitality'],
          [6, "Armourer's Scrap"],
          [1, 'Greater Adept Rune'],
          [1, 'Rune of the Blossom'],
          [1, 'Lesser Ward Rune'],
          [1, 'Rune of Foundations'],
        ],
        'flat.png': 'bad-picture',
      });
    },
    RUN_TIMEOUT_MS,
  );

  it.skipIf(captures === null)(
    'the captures are the gem panel twice, once with a row the reader cut in two, a currency, two uniques, a rare and no card',
    async () => {
      expect(await decided(CAPTURES, captures ?? [])).toEqual({
        'list-gems.png': GEM_ROWS,
        'list-gems-cut.png': GEM_ROWS,
        'glass-orb-of-unmaking.png': ['Orb of Unmaking', null],
        'glass-replica-bloodplay.png': ['Replica Bloodplay', 'Stiletto'],
        'glass-replica-alphas-howl.png': ["Replica Alpha's Howl", 'Sinner Tricorne'],
        'glass-honed-cleaver.png': 'rare-or-magic',
        'empty-floor.png': 'no-card',
      });
    },
    RUN_TIMEOUT_MS,
  );
});
