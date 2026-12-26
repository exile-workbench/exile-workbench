// @layer unit. S16 AC26: the first view-profile link names the session's account, a slug off the form or no link names none.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { accountOf } from './account-page.ts';

describe('accountOf', () => {
  it('the first view-profile/Exile-1234 link answers Exile#1234, a slug failing the form or no link answers null', () => {
    expect(accountOf(readFixture('apps/daemon/src/modules/trade/fixtures/my-account.html'))).toBe(
      'Exile#1234',
    );
    expect(accountOf('<a href="/account/view-profile/Some%20One-1">x</a>')).toBeNull();
    expect(accountOf('<a href="/account/view-profile/Name-12345">x</a>')).toBeNull();
    expect(accountOf('<a href="/account/view-profile/Name-123">x</a>')).toBeNull();
    expect(accountOf('<a href="/account/view-profile/%E0%A4%A">x</a>')).toBeNull();
    expect(accountOf('<html><body>no profile here</body></html>')).toBeNull();
    // The first link decides: a bad first link is null even when a good one follows.
    expect(
      accountOf(
        '<a href="/view-profile/Bad%20Name-1">a</a><a href="/view-profile/Good-1234">b</a>',
      ),
    ).toBeNull();
    expect(accountOf('<a href="/account/view-profile/Ex%C3%AFle_x-0042">x</a>')).toBe(
      'Exïle_x#0042',
    );
    expect(accountOf('<a href="/account/view-profile/a-b-0001">x</a>')).toBe('a-b#0001');
  });
});
