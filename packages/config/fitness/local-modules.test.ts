// @layer module. S27 R21, AC12: no env, flag, route or setting names a local module, one source names the list file.
import { describe, expect, it } from 'vitest';
import { repoRoot, tree } from './cruise.ts';
import { localModuleFindings, sourceFiles } from './local-modules.ts';

const NAME_RULE = 'a file outside the allow-list names localModules';

describe('local-module fitness', () => {
  it('the tree passes', () => {
    const files = sourceFiles(repoRoot());
    // A walk that read nothing would pass for the wrong reason.
    const compose = files.find((f) => f.path === 'apps/daemon/src/compose.ts');
    expect(compose?.text).toContain('createOwnTransport');
    expect(files.map((f) => f.path)).toContain('apps/daemon/src/start/plugins.ts');
    expect(localModuleFindings(files)).toEqual([]);
  });

  it('a planted process.env.EW_LOCAL_MODULES read, a settings schema or route naming localModules, and a module naming local-modules.json each fail naming the planted file', () => {
    expect(localModuleFindings(sourceFiles(tree('local-modules')))).toEqual([
      { rule: NAME_RULE, at: 'apps/daemon/src/modules/planted/index.ts:2' },
      { rule: NAME_RULE, at: 'apps/daemon/src/modules/planted/routes-planted.ts:2' },
      { rule: NAME_RULE, at: 'apps/daemon/src/modules/planted/routes.ts:2' },
      { rule: NAME_RULE, at: 'apps/daemon/src/modules/planted/settings.ts:2' },
      { rule: NAME_RULE, at: 'apps/daemon/src/modules/status/index.ts:2' },
      { rule: 'env names local modules', at: 'apps/daemon/src/start/planted-env.ts:2' },
      { rule: 'env names local modules', at: 'apps/daemon/src/start/planted-env.ts:3' },
      { rule: 'flag names local modules', at: 'apps/daemon/src/start/planted-flag.ts:3' },
      { rule: 'flag names local modules', at: 'apps/daemon/src/start/planted-flag.ts:7' },
      { rule: 'the list file is named', at: 'packages/trade/src/planted-name.ts:2' },
    ]);
  });
});
