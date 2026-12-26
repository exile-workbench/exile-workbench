// @layer unit. S12a R29, S12b R12: the price module's own-accounts key for every case of the contract fixture that
// market-watch's own-key.ts is tested against too, so the two keys cannot drift apart.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { ownAccountsKey } from './cache-key.ts';

const FixtureSchema = z.strictObject({
  source: z.string(),
  cases: z.array(z.strictObject({ names: z.array(z.string()), key: z.string() })).min(1),
});

describe('price own key contract', () => {
  it('ownAccountsKey gives the key of every own-accounts-key.json case', () => {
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
