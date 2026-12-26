// @layer unit. S12a R29, S12b R12: market-watch's own-accounts key equals the price module's for every case of the shared
// contract fixture (a module imports no other module's code, so both sides test against one file).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { ownAccountsKey } from './own-key.ts';

const FixtureSchema = z.strictObject({
  source: z.string(),
  cases: z.array(z.strictObject({ names: z.array(z.string()), key: z.string() })).min(1),
});

describe('market-watch own key contract', () => {
  it('own-key.ts gives the key of every own-accounts-key.json case, the fixture the price module tests ownAccountsKey against too', () => {
    const fixture = parseJson(
      readFixture('apps/daemon/test/fixtures/own-accounts-key.json'),
      FixtureSchema,
      'own-accounts-key',
    );
    expect(fixture.ok).toBe(true);
    const cases = fixture.ok ? fixture.value.cases : [];
    expect(cases.map((c) => ownAccountsKey(c.names))).toEqual(cases.map((c) => c.key));
  });
});
