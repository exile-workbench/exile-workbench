// @layer unit. S35 R4, D-S35-2 (review suspicion): agent.pob2Settings is an absolute local path; a UNC path would open SMB.
import { describe, expect, it } from 'vitest';
import { agentModule } from './index.ts';

const parse = (pob2Settings: string) => agentModule.settings.safeParse({ pob2Settings });

describe('agent settings', () => {
  it('a local absolute path is taken; a relative path and a UNC path (either slash) are refused', () => {
    expect(parse('C:\\PoB2\\Settings.xml').success).toBe(true);
    expect(parse('src\\Settings.xml').success).toBe(false);
    for (const unc of ['\\\\host\\share\\Settings.xml', '//host/share/Settings.xml']) {
      expect(parse(unc).error?.issues[0]?.message).toBe(
        'pob2Settings must be a local path, not a network share',
      );
    }
  });
});
