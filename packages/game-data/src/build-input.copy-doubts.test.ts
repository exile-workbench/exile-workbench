// @layer module. S23 R37, AC31 in PoE2: every outcome with a price names a PoE1 copy, a gem searched by its name included,
// and no whole PoE2 fixture is doubted.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundledBuildDeps } from './build-deps.testkit.ts';
import { traceInput, type BuildDeps } from './build-input.ts';
import { copyDoubts } from './rung0/copy-doubts.ts';

const FOLDER = 'packages/game-data/test/fixtures/poe2';
/** PoE1's own ring, kept among the PoE2 fixtures to be told apart. */
const OF_POE1 = 'tfx/poe1-ring-rare.txt';

describe('the doubts of a PoE2 copy', () => {
  let deps: BuildDeps | undefined;
  beforeAll(async () => {
    deps = await bundledBuildDeps();
  }, 120_000);
  const asked = (itemText: string, allowPartial?: true) => {
    if (deps === undefined) {
      throw new Error('no build deps');
    }
    const { outcome } = traceInput(deps, {
      itemText,
      unidUnique: null,
      league: LeagueIdSchema.parse('Standard'),
      trade: { collapse: 'api', currency: null, listed: null },
      ...(allowPartial === undefined ? {} : { allowPartial }),
    });
    return outcome.ok && outcome.value.kind === 'input' ? outcome.value : null;
  };

  it('a gem both games have, copied in PoE1, is partial for the price check and warned of for an agent', () => {
    const own = readFixture(`${FOLDER}/tfx/skill-gem-frost-bomb.txt`).replaceAll('\r\n', '\n');
    const poe1 = own.replace('Requires: Level 3, 9 Int', 'Requirements:\nLevel: 3\nInt: 9');
    const named = 'This looks like a Path of Exile 1 item, so the price may be wrong.';
    expect(poe1).not.toBe(own);

    expect(asked(own, true)?.partial).toBeUndefined();
    expect(asked(poe1, true)).toMatchObject({ partial: { warnings: [named] } });
    expect(asked(poe1, true)?.warnings[0]).toBe(named);
    expect(asked(poe1)?.warnings[0]).toBe(named);
    expect(asked(poe1)?.partial).toBeUndefined();
    expect(asked(poe1)?.rung0Hash).not.toBe(asked(poe1, true)?.rung0Hash);
  });

  it('no whole PoE2 fixture copy is doubted', () => {
    const names = [...readFixture(`${FOLDER}/SOURCE.md`).matchAll(/^\|\s*`([^`]+\.txt)`/gmu)]
      .map((row) => row[1] ?? '')
      .filter((name) => name !== OF_POE1);
    expect(names.length).toBeGreaterThan(300);
    for (const name of names) {
      expect(copyDoubts(readFixture(`${FOLDER}/${name}`), 'poe2'), name).toEqual([]);
    }
  });
});
