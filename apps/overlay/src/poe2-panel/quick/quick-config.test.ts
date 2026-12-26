// @layer unit. S6 R5, AC5: the upgrade of a stored config adds the quick settings and one quick widget, keeps a cleared key and the version.
import { describe, expect, it } from 'vitest';
import { QUICK_DEFAULTS, QUICK_TYPE, quickAction, upgradeQuick } from './quick-config.ts';

/** A stored EE2 config from before the quick price: the price check and two other widgets, nothing of ours. */
const stored = (): { configVersion: number; widgets: Record<string, unknown>[] } => ({
  configVersion: 35,
  widgets: [
    { wmId: 1, wmType: 'menu' },
    { wmId: 2, wmType: 'price-check', hotkey: 'D', hotkeyHold: 'Ctrl' },
    { wmId: 7, wmType: 'settings' },
  ],
});

const priceCheckOf = (config: ReturnType<typeof stored>): Record<string, unknown> | undefined =>
  config.widgets.find((w) => w['wmType'] === 'price-check');

describe('quick config', () => {
  it('a stored config without suggestQuickKey gains CapsLock, suggestAutoCopy true and one quick widget, a cleared key stays null and configVersion is unchanged', () => {
    const config = stored();
    upgradeQuick(config);
    upgradeQuick(config);

    expect(priceCheckOf(config)).toMatchObject({
      hotkey: 'D',
      suggestQuickKey: 'CapsLock',
      suggestAutoCopy: true,
      screenPriceKey: 'Alt + G',
    });
    const quick = config.widgets.filter((w) => w['wmType'] === QUICK_TYPE);
    expect(quick).toHaveLength(1);
    expect(quick[0]).toMatchObject({
      wmId: 8,
      wmWants: 'hide',
      wmFlags: ['hide-on-blur', 'menu::skip'],
    });
    expect(config.configVersion).toBe(35);

    const cleared = stored();
    Object.assign(cleared.widgets[1] ?? {}, { suggestQuickKey: null, suggestAutoCopy: false });
    upgradeQuick(cleared);
    expect(priceCheckOf(cleared)).toMatchObject({ suggestQuickKey: null, suggestAutoCopy: false });
    expect(cleared.configVersion).toBe(35);
  });

  it('the key is one copy-item action aimed at the quick widget with the overlay focus, none when cleared', () => {
    expect(QUICK_DEFAULTS).toEqual({
      suggestQuickKey: 'CapsLock',
      suggestAutoCopy: true,
      screenPriceKey: 'Alt + G',
    });
    expect(quickAction({ suggestQuickKey: 'CapsLock' })).toEqual({
      shortcut: 'CapsLock',
      action: { type: 'copy-item', target: 'price-suggest-quick', focusOverlay: true },
    });
    expect([null, '', undefined].map((key) => quickAction({ suggestQuickKey: key }))).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('a config with no price-check widget gains only the quick widget', () => {
    const config: { widgets: Record<string, unknown>[] } = { widgets: [] };
    upgradeQuick(config);
    expect(config.widgets.map((w) => [w['wmType'], w['wmId']])).toEqual([[QUICK_TYPE, 1]]);
  });
});
