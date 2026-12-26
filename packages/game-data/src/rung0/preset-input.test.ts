// @layer unit. The active preset's filters from createPresets with the pricing run's trade options, and the rung-0 stats it carries.
import { CurrencyIdSchema, LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { presetInput, type TradeOptions } from './preset-input.ts';

const appTrade = (): TradeOptions => ({ collapse: 'app', currency: null, listed: null });
const standard = () => LeagueIdSchema.parse('Standard');

const statRow = (statRef: string) => ({
  tradeId: [`explicit.${statRef}`],
  statRef,
  text: statRef,
  tag: 'explicit',
  sources: [],
  disabled: true,
});

/** A createPresets double: records the options it was handed and answers two presets, the second active. */
const presetsOf = () => {
  const calls: unknown[] = [];
  const createPresets = (_item: unknown, opts: unknown) => {
    calls.push(opts);
    return {
      active: 'Pseudo',
      presets: [
        { id: 'Base item', filters: { which: 'base' }, stats: [] },
        { id: 'Pseudo', filters: { which: 'active' }, stats: [statRow('a'), statRow('b')] },
      ],
    };
  };
  return { calls, createPresets };
};

describe('preset input', () => {
  it('filters from createPresets with searchStatRange 10, defaultAllSelected false, activateStockFilter false, useEn true, and stats empty on the plain base and waystone paths', () => {
    const { calls, createPresets } = presetsOf();
    const rare = presetInput(createPresets, {
      item: { rarity: 'Rare', category: 'Ring' },
      trade: { collapse: 'api', currency: CurrencyIdSchema.parse('divine'), listed: '1day' },
      league: LeagueIdSchema.parse('Fate of the Vaal'),
    });
    expect(calls[0]).toEqual({
      league: 'Fate of the Vaal',
      currency: 'divine',
      listingType: 'securable',
      collapseListings: 'api',
      activateStockFilter: false,
      searchStatRange: 10,
      useEn: true,
      defaultAllSelected: false,
    });
    expect(rare.ok && rare.value.filters).toEqual({ which: 'active' });
    expect(rare.ok && rare.value.stats.map((s) => s.statRef)).toEqual(['a', 'b']);
    expect(rare.ok && rare.value.presetStats).toHaveLength(2);

    const inputOf = (item: unknown) =>
      presetInput(createPresets, { item, trade: appTrade(), league: standard() });
    const d564 = inputOf({ rarity: 'Normal', category: 'Ring' });
    const waystone = inputOf({ rarity: 'Rare', category: 'Map' });
    const normalWaystone = inputOf({ rarity: 'Normal', category: 'Map' });
    const tablet = inputOf({ rarity: 'Normal', category: 'TowerAugment' });
    expect(d564.ok && d564.value.stats).toEqual([]);
    expect(d564.ok && d564.value.filters).toEqual({ which: 'active' });
    expect(waystone.ok && waystone.value.stats).toEqual([]);
    expect(normalWaystone.ok && normalWaystone.value.stats).toEqual([]);
    expect(tablet.ok && tablet.value.stats).toHaveLength(2);
    expect(calls[1]).toMatchObject({ currency: undefined, collapseListings: 'app' });
  });

  it('an item without a rarity, an unknown answer or a missing active preset is an error', () => {
    const { createPresets } = presetsOf();
    const req = { item: { rarity: 'Rare' }, trade: appTrade(), league: standard() };
    expect(presetInput(createPresets, { ...req, item: {} }).ok).toBe(false);
    expect(presetInput(() => null, req)).toEqual({
      ok: false,
      error: 'ee2 preset: createPresets answered an unknown shape',
    });
    expect(presetInput(() => ({ active: 'X', presets: [] }), req)).toEqual({
      ok: false,
      error: 'ee2 preset: no preset X',
    });
  });
});
