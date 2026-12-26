// @layer unit. S30 R1, D-S30P-4: Status.liquidityPoe1 is PoE1's drain with its read error, exact-optional and nullable; Status.liquidity stays PoE2's.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '../common/parse.ts';
import { parseStatus } from './status.ts';

const m1Status = () => {
  const m1 = parseJson(
    readFixture('packages/contracts/fixtures/status/m1.json'),
    z.looseObject({ status: z.looseObject({}) }),
    'Status fixture',
  );
  if (!m1.ok) {
    throw new Error('the m1 status fixture does not parse');
  }
  return m1.value.status;
};

const DRAIN = { backlog: 0, unreadable: 0, stuck: null } as const;

describe('Status.liquidityPoe1', () => {
  it('a status without it parses, with null, with error null and with an error text parses, one without error or with an unknown member refuses, and liquidity with an error member still refuses', () => {
    const status = m1Status();
    const ok = (parts: Readonly<Record<string, unknown>>): boolean =>
      parseStatus({ ...status, ...parts }).ok;

    expect(Object.hasOwn(status, 'liquidityPoe1')).toBe(false);
    expect(ok({})).toBe(true);
    expect(ok({ liquidityPoe1: null })).toBe(true);
    expect(ok({ liquidityPoe1: { ...DRAIN, error: null } })).toBe(true);
    expect(ok({ liquidityPoe1: { ...DRAIN, error: 'disk I/O error' } })).toBe(true);
    const stuck = { checkId: 1, failures: 2 };
    expect(ok({ liquidityPoe1: { ...DRAIN, stuck, error: null } })).toBe(true);
    expect(ok({ liquidityPoe1: DRAIN })).toBe(false);
    expect(ok({ liquidityPoe1: { ...DRAIN, error: null, extra: 1 } })).toBe(false);
    expect(ok({ liquidityPoe1: { ...DRAIN, error: null, backlog: -1 } })).toBe(false);
    expect(ok({ liquidity: DRAIN })).toBe(true);
    expect(ok({ liquidity: { ...DRAIN, error: null } })).toBe(false);
  });
});
