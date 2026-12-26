// What each Hub seed shares (S31 AC1): the leagues, the stores' types, the unique kinds and the op guard. Test code only.
import { LeagueIdSchema, type Game, type LeagueId, type Result } from '@exile-workbench/contracts';
import type { openPoe1Store } from '../src/start/store.ts';

export const POE1_LEAGUE = 'Mercenaries';
export const POE2_LEAGUE = 'Rise of the Abyssal';
const LEAGUES = { poe1: POE1_LEAGUE, poe2: POE2_LEAGUE } as const satisfies Record<Game, string>;
export const leagueOf = (game: Game): LeagueId => LeagueIdSchema.parse(LEAGUES[game]);
export const HOUR = 3_600_000;
export const DIVINE = 349.9;

type Opened = Awaited<ReturnType<typeof openPoe1Store>>;
export type OneStore = Extract<Opened, { readonly ok: true }>['value'];

/** A store op's value, or a throw naming its step. */
export const must = <T>(step: string, result: Result<T, unknown>): T => {
  if (!result.ok) {
    throw new Error(`${step}: ${JSON.stringify(result.error)}`);
  }
  return result.value;
};

/** A 100-character item name: every cell that shows it cuts it. */
const LONG =
  'Watcher Eye of the Very Long Name of the Very Long Name of the Very Long Name of the Very Long Namex';

export const belt = {
  name: 'Headhunter',
  typeLine: 'Leather Belt',
  baseType: 'Leather Belt',
  frameType: 3,
} as const;
export const boots = {
  name: 'Dusk Trail',
  typeLine: 'Two-Toned Boots',
  baseType: 'Two-Toned Boots',
  frameType: 2,
} as const;
export const jewel = {
  name: LONG,
  typeLine: 'Prismatic Jewel',
  baseType: 'Prismatic Jewel',
  frameType: 3,
} as const;

/** One game's store and what it is seeded with. */
export type Target = { readonly game: Game; readonly store: OneStore; readonly nowMs: number };
