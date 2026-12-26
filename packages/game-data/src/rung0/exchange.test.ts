// @layer unit. S6 R19: the exchange record the name line names, looked up by the rarity line's namespace, with the stack size, and the trade tag map's later record winning.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { exchangeRecordOf } from './exchange.ts';
import { readTradeTagRecords, tradeTagToRefName, type TradeTagRecord } from './trade-tags.ts';

const TFX = 'packages/game-data/test/fixtures/poe2/tfx';

// EE2 items.ndjson lines (icons and unread members dropped), in table order.
const ITEMS = [
  '{"name": "Ahn\'s Citadel", "refName": "Ahn\'s Citadel", "namespace": "GEM", "tags": [], "tradeTag": "ahns-citadel"}',
  '{"name": "Ahn\'s Citadel", "refName": "Ahn\'s Citadel", "namespace": "ITEM", "tags": [], "tradeTag": "ahns-citadel-item"}',
  '{"name": "Orb of Alchemy", "refName": "Orb of Alchemy", "namespace": "ITEM", "tags": [], "tradeTag": "alch"}',
  '{"name": "Orb of Alchemy", "refName": "Orb of Alchemy", "namespace": "GEM", "tags": [], "tradeTag": "alch-gem"}',
  '{"name": "Azmeri Reliquary Key", "refName": "Azmeri Reliquary Key", "namespace": "ITEM", "tags": [], "tradeTag": "azmeri-reliquary-key"}',
  '{"name": "Vial of Sacred Water", "refName": "Vial of Sacred Water", "namespace": "ITEM", "tags": [], "tradeTag": "vial-of-sacred-water"}',
  '{"name": "Expedition Logbook", "refName": "Expedition Logbook", "namespace": "ITEM", "tags": [], "tradeTag": "expedition-logbook"}',
  '{"name": "Prismatic Ring", "refName": "Prismatic Ring", "namespace": "ITEM", "tags": [], "craftable": {"category": "Ring"}}',
  '{"name": "Orb of Extraction", "refName": "Orb of Extraction", "namespace": "ITEM", "tags": [], "tradeTag": "orb-of-extraction"}',
  '{"name": "Orb of Extraction", "refName": "Orb of Extraction Again", "namespace": "ITEM", "tags": [], "tradeTag": "orb-of-extraction"}',
].join('\n');

const records = (): readonly TradeTagRecord[] => {
  const read = readTradeTagRecords(`${ITEMS}\n`, () => undefined);
  if (!read.ok) {
    throw new Error(read.error);
  }
  return read.value;
};

describe('exchange record', () => {
  it('Gem in GEM, Currency in ITEM, Normal or Quest without a modifier section in ITEM, stackSize the digits before the slash, and a later tradeTag record overwrites an earlier one', () => {
    const table = records();
    const of = (name: string) => exchangeRecordOf(readFixture(`${TFX}/${name}`), table);

    // Gem rarity reads the GEM namespace, Currency the ITEM one.
    expect(of('exchange-lineage-gem.txt')).toEqual({
      refName: "Ahn's Citadel",
      tradeTag: 'ahns-citadel',
      stackSize: null,
    });
    expect(of('exchange-currency-alchemy.txt')).toEqual({
      refName: 'Orb of Alchemy',
      tradeTag: 'alch',
      stackSize: 7,
    });
    // Normal and Quest without a modifier section read ITEM; with one (the logbook's implicit) none.
    expect(of('exchange-vault-key.txt')).toEqual({
      refName: 'Azmeri Reliquary Key',
      tradeTag: 'azmeri-reliquary-key',
      stackSize: null,
    });
    expect(of('quest-vial-of-sacred-water.txt')?.tradeTag).toBe('vial-of-sacred-water');
    expect(of('logbook-normal.txt')).toBeNull();
    // Any other rarity, or a record with no trade tag, is no exchange record.
    expect(of('ring-rare.txt')).toBeNull();
    expect(of('ring-normal.txt')).toBeNull();
    expect(
      exchangeRecordOf('Item Class: Support Gems\nRarity: Rare\nOrb of Alchemy\n', table),
    ).toBeNull();

    // stackSize: the digits before the slash, thousands separators dropped; CRLF and the cannot-use line read too.
    expect(
      exchangeRecordOf(
        'Item Class: Stackable Currency\r\nRarity: Currency\r\nOrb of Alchemy\r\n--------\r\nStack Size: 1,234/5,000\r\n',
        table,
      )?.stackSize,
    ).toBe(1234);
    expect(
      exchangeRecordOf(
        "Item Class: Support Gems\nRarity: Gem\nYou cannot use this item. Its stats will be ignored\n--------\nAhn's Citadel\n--------\nStack Size: 3/10\n",
        table,
      ),
    ).toEqual({ refName: "Ahn's Citadel", tradeTag: 'ahns-citadel', stackSize: 3 });

    // The trade tag map: a later record overwrites an earlier one.
    const map = Object.fromEntries(tradeTagToRefName(table));
    expect(map['alch']).toBe('Orb of Alchemy');
    expect(map['orb-of-extraction']).toBe('Orb of Extraction Again');
  });
});
