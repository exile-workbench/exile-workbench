// @layer unit. S21 R8, AC7: PriceProgressSchema accepts its frames, refuses each bad row at its path, and its largest frame fits the bus.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { PRICE_PROGRESS_FRAMES, priceProgressCases } from '../../fixtures/all-cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJsonText } from '../json.ts';
import { PRICE_PROGRESS_KIND, PriceProgressSchema } from './progress.ts';

// apps/daemon/src/bus.ts refuses a frame over this many bytes.
const MAX_FRAME_BYTES = 16384;

const largestFrame = (): unknown => {
  const json = parseJsonText(readFixture('packages/contracts/fixtures/price-progress/frames.json'));
  if (!json.ok || typeof json.value !== 'object' || json.value === null) {
    throw new Error('frames.json does not parse');
  }
  return Object.entries(json.value).find(([label]) => label === 'largest')?.[1];
};

describe('PriceProgressSchema', () => {
  it('accepts every valid frame of the fixture', () => {
    const fixtures = priceProgressCases.flatMap(runCase).filter((o) => o.row === 'fixture');

    expect(fixtures.map((o) => o.label)).toEqual([...PRICE_PROGRESS_FRAMES]);
    expect(fixtures.filter((o) => !o.passed)).toEqual([]);
  });

  it('refuses each of its 8 bad rows at its path: bad ask ids, n above of, of 14, a negative ms, a provisional with info set and an extra member', () => {
    const mutations = priceProgressCases.flatMap(runCase).filter((o) => o.row === 'mutation');

    expect(mutations).toHaveLength(8);
    expect(mutations.filter((o) => !o.passed)).toEqual([]);
  });

  it('carries its largest frame on the bus under 16384 bytes', () => {
    const data = PriceProgressSchema.parse(largestFrame());
    const frame = {
      type: 'telemetry',
      seq: Number.MAX_SAFE_INTEGER,
      at: 1.2345678901234567e300,
      kind: PRICE_PROGRESS_KIND,
      data,
    };
    expect(new TextEncoder().encode(JSON.stringify(frame)).length).toBeLessThan(MAX_FRAME_BYTES);
  });
});
