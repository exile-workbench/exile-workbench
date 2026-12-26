// @layer module. S23 R12, AC9: an unidentified Blood Raiment (three uniques in APT's table) with no pick answers the three
// names in table order, a listed pick an exact input, another pick S6 R17's bad-request.
import { beforeAll, describe, expect, it } from 'vitest';
import type { AptCore } from '../apt/core.ts';
import { itemText, loadAptCore } from './apt-core.testkit.ts';
import { routePoe1 } from './route.ts';
import { poe1UniqueRecords } from './unique-candidates.ts';

const NAMES = ['Replica Eternity Shroud', "Saqawal's Nest", 'The Eternity Shroud'] as const;

describe('PoE1 unique candidates', () => {
  let core: AptCore | null = null;
  beforeAll(async () => {
    core = await loadAptCore();
  }, 120_000);

  it('a base with three uniques and no pick answers the three names in table order, a listed pick an exact input, another pick bad-request with S6 R17 text', () => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const loaded = core;
    const uniques = poe1UniqueRecords(loaded.itemsWith('"unique":'));
    const route = (unidUnique: string | null) =>
      routePoe1(loaded, { itemText: itemText('15-unid-unique-three'), unidUnique }, uniques);
    expect(route(null)).toEqual({
      ok: true,
      value: { kind: 'unique-candidates', base: 'Blood Raiment', names: NAMES, warnings: [] },
    });
    expect(route("Saqawal's Nest")).toEqual({
      ok: true,
      value: {
        kind: 'exact',
        path: 'unidentified-unique',
        refName: "Saqawal's Nest",
        identified: false,
        warnings: [],
      },
    });
    expect(route('Kaom’s Heart')).toEqual({
      ok: false,
      error: {
        reason: 'bad-request',
        error: `unidUnique "Kaom’s Heart" is not one of the uniques of Blood Raiment: ${NAMES.join(', ')}`,
      },
    });
  });
});
