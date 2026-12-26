// @layer module. S48 R18, R20 / AC11: three files hold a computed import(), one names the plugins folder, the plugins section's own files alone name its members; a planted tree shows each rule fails naming the file.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { sourceFiles } from './local-modules.ts';
import { pluginFindings, RULES } from './plugins.ts';

describe('plugin fitness', () => {
  it('the tree passes', () => {
    const files = sourceFiles(repoRoot());

    // A walk that missed the hosts would pass for the wrong reason.
    expect(files.map((f) => f.path)).toEqual(
      expect.arrayContaining([
        'apps/daemon/src/start/plugins.ts',
        'apps/daemon/hub/src/screens/plugin/plugin-host.ts',
        'apps/overlay/src/plugin-panel/PluginPanelHost.vue',
      ]),
    );
    expect(pluginFindings(files)).toEqual([]);
  });

  it('a planted third computed import, a planted plugins-folder read and a planted plugin literal each fail naming the file', () => {
    expect(pluginFindings(sourceFiles(tree('plugins')))).toEqual([
      { rule: RULES.folder, at: 'apps/daemon/src/modules/planted/folder.ts:2' },
      { rule: RULES.section, at: 'apps/daemon/src/modules/planted/literal.ts:1' },
      { rule: RULES.section, at: 'apps/daemon/src/modules/planted/literal.ts:2' },
      { rule: RULES.import, at: 'apps/daemon/src/modules/planted/loader.ts:3' },
    ]);
  });
});
