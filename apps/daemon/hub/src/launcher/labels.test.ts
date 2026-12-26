// @layer unit. S16 R21, S48 R38: what the Configure page tells of the game logs is what the characters module does with them.
import { describe, expect, it } from 'vitest';
import { labelOf } from './labels.ts';

describe('the Configure page labels', () => {
  it('the game log switch names when each log is read and all that is kept of it', () => {
    const { hint } = labelOf('characters', ['enabled']);
    // modules/characters/index.ts isAsked: a ready plugin asks for both logs, the pob module for PoE2's.
    expect(hint).toContain("PoE2's log is read while Path of Building or a plugin is on");
    expect(hint).toContain("PoE1's while a plugin is on");
    // game-data's SeenCharacterSchema.
    expect(hint).toContain('the name, class, level, league and time of each character it names');
  });

  it('the PoB2 settings file says that its sign-in is used, renewed and written back', () => {
    const { hint } = labelOf('agent', ['pob2Settings']);
    // trade's http/oauth-transport.ts and session/pob2-renew.ts.
    expect(hint).toContain("signs in to the Path of Exile API with Path of Building 2's own login");
    expect(hint).toContain('renews that login when it has expired and writes the new one back');
  });
});
