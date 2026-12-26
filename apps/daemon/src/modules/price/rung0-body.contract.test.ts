// @layer module. The pricing run's buildQuery over each corpus PricingInput writes the expected rung0.body byte for byte.
// eslint-disable-next-line no-restricted-imports -- the test lists the corpus folder, which readFixture cannot
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { buildQuery } from '@exile-workbench/pricing';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openGameData } from '../../start/game-data.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const FOLDER = 'packages/game-data/test/fixtures/poe2';
const ITEMS = fileURLToPath(new URL(`../../../../../${FOLDER}/items/`, import.meta.url));

const ExpectedSchema = z.looseObject({
  rung0: z
    .looseObject({ body: z.string().nullable().optional(), bodyError: z.string().nullable() })
    .optional(),
});

/** The expected outcome of one corpus text: its body, the recorded reason it has none (`bodyError`), or null with no rung0. */
const expectedBody = (name: string): Result<string, string> | null => {
  const want = parseJson(
    readFixture(`${FOLDER}/expected/${name.replace(/\.txt$/, '.json')}`),
    ExpectedSchema,
    name,
  );
  if (!want.ok) {
    throw new Error(`${name}: expected file unreadable`);
  }
  const rung0 = want.value.rung0;
  if (rung0 === undefined) {
    return null;
  }
  if (rung0.bodyError !== null) {
    return { ok: false, error: rung0.bodyError };
  }
  return typeof rung0.body === 'string' ? { ok: true, value: rung0.body } : null;
};

/** The body the pricing run's builder writes for one corpus text, or why there is none. */
const builtBody = (data: GameData, name: string): Result<string, string> => {
  const built = data.buildInput({
    itemText: readFixture(`${FOLDER}/items/${name}`),
    unidUnique: null,
    league: LeagueIdSchema.parse('Standard'),
    trade: { collapse: 'api', currency: null, listed: null },
  });
  if (!built.ok) {
    return { ok: false, error: `refused: ${built.error.reason}: ${built.error.error}` };
  }
  if (built.value.kind !== 'input') {
    return { ok: false, error: 'no PricingInput' };
  }
  const { input } = built.value;
  const body = buildQuery(input, input.stats);
  return body.ok ? { ok: true, value: body.value.text } : { ok: false, error: body.error.kind };
};

describe('rung0 body', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  it('the query builder over each PricingInput of the corpus writes the expected rung0.body byte for byte, and an entry with a bodyError builds no body for exactly that reason', () => {
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    const data = gameData.value;
    const compared = readdirSync(ITEMS)
      .filter((n) => n.endsWith('.txt'))
      .map((name) => ({ name, want: expectedBody(name) }))
      .filter((c): c is { name: string; want: Result<string, string> } => c.want !== null);
    const differ = compared
      .map(({ name, want }) => ({ name, want, got: builtBody(data, name) }))
      .filter(({ want, got }) => JSON.stringify(want) !== JSON.stringify(got))
      .map(({ name, got }) => (got.ok ? name : `${name}: ${got.error}`));
    // The five 1.0-renamed lines EE2 aa52f640 no longer reads.
    expect(compared.filter((c) => !c.want.ok).map((c) => c.name)).toEqual([
      'amulet-e6a829605f59.txt',
      'jewel-800559d21386.txt',
      'spec-game-magic-charm.txt',
      'spec-game-magic-relic.txt',
      'spec-hand-magic-charm-quality-23.txt',
      'spec-hand-rare-quiver.txt',
    ]);
    expect(differ).toEqual([]);
    expect(compared.length).toBeGreaterThan(0);
  });
});
