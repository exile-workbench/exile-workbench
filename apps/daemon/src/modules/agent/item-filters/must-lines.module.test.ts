// @layer module. The filters door over the real GameData of both games with several must lines on one base: each line keeps
// a filter of its own at its own value, though the price check searches a total over them, which another line can fill.
import type { Game, Result } from '@exile-workbench/contracts';
import { AgentItemFiltersAnswerSchema } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { beforeAll, describe, expect, it } from 'vitest';
import { gameDataDir, openPoe2GameData } from '../../../start/game-data.testing.ts';
import { loadPoe1GameData } from '../../../start/game-data.ts';
import { post, serveFilters } from './filters-door.testing.ts';

const SILENT = { debug: () => undefined, info: () => undefined, error: () => undefined } as const;
const GLOVES = { poe1: 'Iron Gauntlets', poe2: 'Knightly Mitts' } as const;

const FIRE = '+37% to Fire Resistance';
const COLD = '+30% to Cold Resistance';
const LIGHTNING = '+25% to Lightning Resistance';
const CHAOS = '+20% to Chaos Resistance';
const DEXTERITY = '+33 to Dexterity';
const STRENGTH = '+21 to Strength';
const LIFE = '+80 to maximum Life';
const OWN: Readonly<Record<string, string>> = {
  [FIRE]: 'explicit.stat_3372524247 37',
  [COLD]: 'explicit.stat_4220027924 30',
  [LIGHTNING]: 'explicit.stat_1671376347 25',
  [CHAOS]: 'explicit.stat_2923486259 20',
  [DEXTERITY]: 'explicit.stat_3261801346 33',
  [STRENGTH]: 'explicit.stat_4080418644 21',
  [LIFE]: 'explicit.stat_3299347043 80',
} as const;

describe.each(['poe1', 'poe2'] as const)('several must lines, %s', (game: Game) => {
  // One GameData for the file (expensive, read-only).
  const shared: { gameData: Result<GameData, string> | null } = { gameData: null };
  beforeAll(async () => {
    shared.gameData =
      game === 'poe2'
        ? await openPoe2GameData()
        : await loadPoe1GameData(
            {
              dir: gameDataDir(),
              bundleUrl: await ensureEe2CoreBundle(),
              aptBundleUrl: await ensureAptCoreBundle(),
            },
            SILENT,
          );
  }, 120_000);

  it.each([
    [[FIRE]],
    [[FIRE, COLD]],
    [[FIRE, COLD, LIGHTNING]],
    [[FIRE, COLD, LIGHTNING, CHAOS]],
    [[FIRE, DEXTERITY]],
    [[DEXTERITY, STRENGTH]],
    [[LIFE, STRENGTH, COLD]],
  ])('%j: each has its own filter at its own value', async (lines) => {
    if (shared.gameData?.ok !== true) {
      throw new Error(`no ${game} GameData`);
    }
    const s = await serveFilters(game, shared.gameData.value);
    const { body } = await post(s, {
      ...(game === 'poe2' ? { game } : {}),
      ...{ purpose: 'pob upgrades Gloves', rarity: 'rare', baseType: GLOVES[game] },
      mods: { explicit: lines.map((line) => [line]) },
    });
    const { stats, unmapped } = AgentItemFiltersAnswerSchema.parse(body);
    const own = stats
      .filter(({ tag }) => tag !== 'pseudo')
      .map(({ lines: held, filters }) => [
        held.join(' | '),
        filters.map(({ id, value }) => `${id} ${String(value.min)}`).join(', '),
      ]);

    expect(new Map(own.map(([line = '', filter]) => [line, filter]))).toEqual(
      new Map(lines.map((line) => [line, OWN[line]])),
    );
    expect(own).toHaveLength(lines.length);
    expect(unmapped).toEqual([]);
  });
});
