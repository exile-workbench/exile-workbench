// @layer unit. A priced run or answer carries added warnings after its own, in order; a refusal and no warnings pass
// through untouched.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { withWarningsAfter } from './price-warnings.ts';

type Ran = Result<{ readonly warnings: readonly string[]; readonly price: number }, string>;

describe('withWarningsAfter', () => {
  it('appends after the own warnings, keeps every other member, and passes a refusal or an empty list through', () => {
    const priced: Ran = { ok: true, value: { warnings: ['own'], price: 3 } };
    const refused: Ran = { ok: false, error: 'refused' };

    expect(withWarningsAfter(priced, ['a', 'a', 'b'])).toEqual({
      ok: true,
      value: { warnings: ['own', 'a', 'a', 'b'], price: 3 },
    });
    expect(withWarningsAfter(priced, [])).toBe(priced);
    expect(withWarningsAfter(refused, ['a'])).toBe(refused);
  });
});
