// @layer module. S24 R6, AC3, S39 R1: apt/0008 only adds the quick widget's registration, the price-check widget's members
// and their defaults, the hotkey rows of the quick and the screen key and their copy-item actions, the auto-copy checkbox
// and the every-load upgrade, with APT's configVersion left as it is; the logic is the mount's (poe1-adapter/quick-config.ts).
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { poe1Quick } from '../../src/poe1-adapter/quick-config.ts';
import { applyPatches, patchNames } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const PATCH = '0008-quick-price.patch';
const WEB = 'renderer/src/web';

describe('apt 0008 quick price', () => {
  let tree = '';

  beforeAll(async () => {
    tree = await applyPatches('apt', ['0007-mount-panel.patch', PATCH]);
  }, loadScaledMs(120_000));
  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('adds only the registration, the members, the two hotkey rows with their copy-item actions, the checkbox and the upgrade, with no configVersion bump', () => {
    const patch = readFileSync(join(repo, 'patches', 'apt', PATCH), 'utf8');
    const files = [...patch.matchAll(/^diff --git a\/(\S+) /gmu)].map((m) => m[1]);
    expect(files).toEqual([
      `${WEB}/Config.ts`,
      `${WEB}/overlay/widget-registry.ts`,
      `${WEB}/price-check/PriceCheckWindow.vue`,
      `${WEB}/price-check/settings-price-check.vue`,
      `${WEB}/settings/hotkeys.vue`,
    ]);
    expect(patchNames('apt')).toContain(PATCH);
    const removed = patch
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('-') && !line.startsWith('---'));
    expect(removed).toEqual([]);
    expect(patch).not.toMatch(/^\+.*configVersion\s*[:=]/mu);

    const read = (file: string): string => readFileSync(join(tree, WEB, file), 'utf8');
    const registry = read('overlay/widget-registry.ts');
    expect(registry).toContain(
      "const ewHost = registerPoe1({ ipc: Host, priceCheck: () => AppConfig('price-check'), frame: Widget })",
    );
    expect(registry).toContain('registry.widgets.push(poe1Quick.widget(Poe1QuickWidget, ewHost)');
    const config = read('Config.ts');
    expect(config).toContain('poe1Quick.upgrade(config as unknown as');
    expect(config).toContain('const quick = poe1Quick.action(priceCheck)');
    expect(config).toContain('configVersion: 18,');
    expect(read('price-check/PriceCheckWindow.vue')).toContain('...poe1Quick.defaults,');
    expect(read('price-check/settings-price-check.vue')).toContain(
      'v-model="suggestAutoCopy">Copy the suggested price to the clipboard</ui-checkbox>',
    );
    expect(config).toContain('const screenPrice = poe1Quick.screenAction(priceCheck)');
    expect(config).toContain('if (screenPrice) actions.push(screenPrice)');
    const hotkeys = read('settings/hotkeys.vue');
    expect(hotkeys).toContain("'suggestQuickKey')");
    expect(hotkeys).toContain("'screenPriceKey')");
  });

  it('the members default to CapsLock, Alt + G and auto-copy on, the key sends its item to the quick widget with the overlay focused, and a stored config gains both and one quick widget on every load', () => {
    expect(poe1Quick.defaults).toEqual({
      suggestQuickKey: 'CapsLock',
      suggestAutoCopy: true,
      screenPriceKey: 'Alt + G',
    });
    expect(poe1Quick.action({ suggestQuickKey: 'CapsLock' })).toEqual({
      shortcut: 'CapsLock',
      action: { type: 'copy-item', target: poe1Quick.type, focusOverlay: true },
    });
    expect(poe1Quick.action({ suggestQuickKey: null })).toBeNull();

    const widgets: Record<string, unknown>[] = [
      { wmId: 3, wmType: 'price-check', merchantOnly: true },
      { wmId: 7, wmType: 'item-check' },
    ];
    const stored = { configVersion: 18, widgets };
    poe1Quick.upgrade(stored);
    poe1Quick.upgrade(stored);

    expect(stored.configVersion).toBe(18);
    expect(stored.widgets[0]).toMatchObject({ suggestQuickKey: 'CapsLock', suggestAutoCopy: true });
    expect(stored.widgets.filter((w) => w['wmType'] === poe1Quick.type)).toEqual([
      expect.objectContaining({ wmId: 8, wmWants: 'hide', wmZorder: 'exclusive' }),
    ]);
  });
});
