// @layer unit. S4 Task 7 (R4): the 33-row category table copied from `Poe2TradeRequest.cs:31-66`, plus Targe (EE2 aa52f640), Crest Shield (ee2/0011) and Trap (S6 R14, amended 13.12.2026).
import { describe, expect, it } from 'vitest';
import { CATEGORY_TO_TRADE_ID, categoryTradeId } from './categories.ts';

describe('categoryTradeId', () => {
  it('the table holds the 33 rows of the old builder, Targe, Crest Shield and Trap', () => {
    expect(Object.keys(CATEGORY_TO_TRADE_ID)).toHaveLength(36);
    // EE2's pathofexile-trade.ts maps ItemCategory.Trap so.
    expect(categoryTradeId('TrapTool')).toBe('weapon.trap');
    expect(categoryTradeId('Trap')).toBeNull();
  });

  it('searches a tower shield, a Targe and a Crest Shield under the ids EE2 66029a3d gives each', () => {
    expect(categoryTradeId('Shield')).toBe('armour.towershield');
    expect(categoryTradeId('Targe')).toBe('armour.targe');
    expect(categoryTradeId('CrestShield')).toBe('armour.crestshield');
    expect(categoryTradeId('Crest Shield')).toBeNull();
  });

  it('answers the old rows by the parser category strings', () => {
    expect(categoryTradeId('Ring')).toBe('accessory.ring');
    expect(categoryTradeId('Body Armour')).toBe('armour.chest');
    expect(categoryTradeId('One Hand Sword')).toBe('weapon.onesword');
    expect(categoryTradeId('Charm')).toBe('flask.charm');
    expect(categoryTradeId('TowerAugment')).toBe('map.tablet');
    expect(categoryTradeId('Map')).toBe('map');
  });

  it('answers null for an unknown category, an inherited key and a ported kind without a trade id', () => {
    expect(categoryTradeId('Relic')).toBeNull();
    expect(categoryTradeId('UncutSkillGem')).toBeNull();
    expect(categoryTradeId('constructor')).toBeNull();
    expect(categoryTradeId('ring')).toBeNull();
  });
});
