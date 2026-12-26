// @layer unit. S23 R26 (Task 10): the recorded PoE1 dense overview parses with its unknown members kept, and every
// mutation of a member APT reads refuses at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { ninjaPoe1DenseCase } from '../../fixtures/ninja-poe1.cases.ts';
import { parseJsonText } from '../json.ts';
import { NinjaPoe1DenseSchema } from './dense-overview.ts';

describe('NinjaPoe1Dense', () => {
  it('the recorded overview passes and each mutation fails at its path', () => {
    const failed = runCase(ninjaPoe1DenseCase).filter((row) => !row.passed);
    expect(failed.map((row) => `${row.label}: ${row.detail}`)).toEqual([]);
  });

  it('keeps the unknown currencyOverviews and source members and reads Divine Orb at 349.9 chaos', () => {
    const json = parseJsonText(
      readFixture('packages/contracts/fixtures/ninja-poe1/dense-overview.json'),
    );
    const parsed = json.ok ? NinjaPoe1DenseSchema.safeParse(json.value) : null;
    expect(parsed?.success).toBe(true);
    const dense = parsed?.success === true ? parsed.data : null;
    expect(dense !== null && 'currencyOverviews' in dense).toBe(true);
    expect(dense?.itemOverviews[0]?.['source']).toBe('poe.ninja');
    expect(dense?.itemOverviews[0]?.lines.find((line) => line.name === 'Divine Orb')?.chaos).toBe(
      349.9,
    );
  });
});
