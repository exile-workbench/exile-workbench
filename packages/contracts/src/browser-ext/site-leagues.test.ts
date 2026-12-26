// @layer unit. The PC league names of the trade site's list: its order kept, another realm, a bad entry and a repeated name left out alone.
import { describe, expect, it } from 'vitest';
import { siteLeagueNames } from './site-leagues.ts';

const entry = (id: unknown, realm = 'pc') => ({ id, realm, text: 'x' });

describe('site league names', () => {
  it('one name no league can have, a broken entry or another realm drops that entry alone', () => {
    const result = [
      entry('Covens'),
      entry('50% / off'),
      entry(7),
      null,
      entry('Dawn', 'sony'),
      entry('Standard'),
    ];
    expect(siteLeagueNames({ result }, 'pc')).toEqual(['Covens', 'Standard']);
  });

  it('an answer that is no list has no names', () => {
    expect([{ error: 1 }, null, [], { result: 'x' }].map((v) => siteLeagueNames(v, 'pc'))).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });
});
