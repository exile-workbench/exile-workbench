// @layer module. S12b R26, AC44: a listing our own weighted search found builds the input of its item's text, over the real bundle.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJsonText } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundledBuildDeps } from '../build-deps.testkit.ts';
import { buildInput, type BuildDeps } from '../build-input.ts';
import { buildListingInput } from './build-listing-input.ts';

const RING = 'packages/game-data/test/fixtures/poe2/listings/kraken-loop-pearl-ring';
const RING_TEXT = readFixture(`${RING}.txt`);
const league = LeagueIdSchema.parse('Standard');
const trade = { collapse: 'api', currency: null, listed: null } as const;
const RowSchema = z.looseObject({ id: z.string(), item: z.looseObject({}) });

/** The ring's recorded fetch row with more members on its item. */
const rowWith = (more: object) => {
  const json = parseJsonText(readFixture(`${RING}.fetch.json`));
  const row = RowSchema.parse(json.ok ? json.value : null);
  return { ...row, item: { ...row.item, ...more } };
};

describe('a listing our own search found', () => {
  let deps: BuildDeps | null = null;
  const ready = (): BuildDeps => {
    if (deps === null) {
      throw new Error('no build deps');
    }
    return deps;
  };
  const ofText = (itemText: string) =>
    buildInput(ready(), { itemText, unidUnique: null, league, trade });
  const ofRow = (listing: unknown) => buildListingInput(ready(), { listing, league, trade });

  beforeAll(async () => {
    deps = await bundledBuildDeps();
  }, 120_000);

  it('with the sum of that search on it is priced as its text is, without itself', () => {
    const sum = { description: 'Sum: 0.7461', domain: 'pseudo', hash: 'statgroup.0' };
    const row = rowWith({ pseudoMods: [sum] });
    const fromText = ofText(RING_TEXT);
    if (!fromText.ok || fromText.value.kind !== 'input') {
      throw new Error(JSON.stringify(fromText));
    }
    const { value } = fromText;

    expect(ofRow(row)).toEqual({
      ok: true,
      value: { ...value, input: { ...value.input, excludeListingIds: [row.id] } },
    });
  });

  it('that is sanctified is refused in the words of its text', () => {
    const fromText = ofText(`${RING_TEXT.trimEnd()}\n--------\nSanctified\n`);

    expect(fromText).toMatchObject({ error: { error: 'item kind not ported: Sanctified Ring' } });
    expect(ofRow(rowWith({ sanctified: true }))).toEqual(fromText);
  });
});
