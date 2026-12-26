// @layer unit. S32 R5, AC4 (the selection part): the gate builds the extension when the affected set holds apps/browser-ext or packages/contracts, and only then.
import { describe, expect, it } from 'vitest';
import { extensionBuildWanted } from './gate.mjs';

const ws = (dir: string) => ({ dir, name: dir, uses: [] });

describe('gate extension build leg', () => {
  it('apps/browser-ext or packages/contracts in the affected set wants the build; another workspace or none does not', () => {
    expect(extensionBuildWanted([ws('apps/browser-ext')])).toBe(true);
    expect(extensionBuildWanted([ws('apps/daemon'), ws('packages/contracts')])).toBe(true);
    expect(extensionBuildWanted([ws('apps/daemon'), ws('packages/trade')])).toBe(false);
    expect(extensionBuildWanted([])).toBe(false);
  });
});
