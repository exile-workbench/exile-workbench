// @layer unit. S23 AC22 (R27): the PoE1 rates off the split pass, Divine Orb taken from 30 chaos up, chaos 1.
import { CurrencyIdSchema, type NinjaPoe1Line } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { poe1RatesOf } from './rates.ts';
import { splitDense } from './split.ts';

const FROM = {
  source: 'archived',
  downloadedMs: 1_800_000_000_000,
  bodySha256: 'a'.repeat(64),
} as const;

/** A compact body in poe.ninja's form, the blocks in order (`"copies": "synthetic"`). */
const bodyOf = (blocks: Readonly<Record<string, readonly NinjaPoe1Line[]>>): string =>
  JSON.stringify({
    itemOverviews: Object.entries(blocks).map(([type, lines]) => ({ type, lines })),
  });

const divineOf = (chaos: number) =>
  poe1RatesOf(splitDense(bodyOf({ Currency: [{ name: 'Divine Orb', chaos, graph: [] }] })), FROM);

describe('PoE1 rates', () => {
  it('Divine Orb at 195 chaos answers divine 195 and chaos 1', () => {
    const rates = divineOf(195);
    expect(
      ['divine', 'chaos'].map((id) => rates?.rateOf(CurrencyIdSchema.parse(id)) ?? null),
    ).toEqual([195, 1]);
  });

  it('at 25 no divine rate', () => {
    expect(divineOf(25)).toBeNull();
  });

  it('a variant Divine Orb line or a body without the block marker gives no divine rate', () => {
    const variant = splitDense(
      bodyOf({ Currency: [{ name: 'Divine Orb', chaos: 195, variant: 'x' }] }),
    );
    const pretty = splitDense(
      JSON.stringify({ itemOverviews: [{ type: 'Currency', lines: [] }] }, null, 1),
    );
    expect([poe1RatesOf(variant, FROM), pretty.types]).toEqual([null, []]);
  });
});
