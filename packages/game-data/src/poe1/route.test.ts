// @layer module. S23 R10, R13, AC8: one fixture per R10 route answers its route in order, the exchange record on routes 1
// and 2, and the quest item refuses not-ported naming its kind.
import { beforeAll, describe, expect, it } from 'vitest';
import type { AptCore } from '../apt/core.ts';
import { itemText, loadAptCore } from './apt-core.testkit.ts';
import { tradeTagToRefNameOf } from './exchange.ts';
import { routePoe1 } from './route.ts';
import { poe1UniqueRecords } from './unique-candidates.ts';

const FIXTURES = [
  '01-chaos-orb-stack',
  '02-divination-card',
  '03-unid-unique-resolved',
  '04-unid-unique-unresolved',
  '05-unid-rare',
  '06-forbidden-tome',
  '07-mercenary-warrant',
  '08-gem',
  '09-corpse',
  '10-captured-beast',
  '11-rare',
  '12-identified-unique',
  '13-normal-base',
  '14-quest-item',
] as const;

describe('PoE1 routes', () => {
  let core: AptCore | null = null;
  beforeAll(async () => {
    core = await loadAptCore();
  }, 120_000);

  it('the fourteen fixtures answer their R10 route in order with the exchange record for routes 1 and 2, and the quest item refuses not-ported naming its kind', () => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const loaded = core;
    const uniques = poe1UniqueRecords(loaded.itemsWith('"unique":'));
    const routes = FIXTURES.map((name) => {
      const routed = routePoe1(loaded, { itemText: itemText(name), unidUnique: null }, uniques);
      if (!routed.ok) {
        return ['refused', routed.error.reason, routed.error.error];
      }
      const { value } = routed;
      switch (value.kind) {
        case 'exchange':
          return [value.kind, value.record];
        case 'exact':
          return [value.path, value.refName, value.identified];
        case 'unique-candidates':
          return [value.kind, value.base, value.names];
        case 'ladder':
          return [value.kind];
      }
    });
    expect(routes).toEqual([
      ['exchange', { refName: 'Chaos Orb', tradeTag: 'chaos', stackSize: 10 }],
      ['exchange', { refName: 'The Forsaken', tradeTag: null, stackSize: 1 }],
      ['unidentified-unique', 'Belly of the Beast', false],
      ['unique-candidates', 'Colossal Tower Shield', ["Ahn's Heritage", 'Dawnbreaker']],
      ['unidentified', 'Ezomyte Axe', false],
      ['by-name', 'Forbidden Tome', true],
      ['by-name', 'Mercenary Warrant', true],
      ['gem', 'Cleave', true],
      ['corpse', 'Frozen Cannibal', true],
      ['beast', 'Black Mórrigan', true],
      ['ladder'],
      ['ladder'],
      ['base', 'Two-Stone Ring', true],
      ['refused', 'not-ported', 'item kind not ported: Quest Quest Items'],
    ]);
  });

  it('tradeTagToRefName maps every APT record with a trade tag to its refName, a later record overwriting an earlier one', () => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const map = tradeTagToRefNameOf(core.itemsWith('"tradeTag"'));
    const later = tradeTagToRefNameOf([
      { refName: 'First', tradeTag: 't' },
      { refName: 'No tag' },
      { refName: 'Second', tradeTag: 't' },
    ]);
    expect([map.get('chaos'), later.get('t'), later.size]).toEqual(['Chaos Orb', 'Second', 1]);
  });
});
