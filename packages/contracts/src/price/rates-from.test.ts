// @layer unit. S37 AC10: RatesFrom names the fallback sources and still reads every stored run of S8's two.
import { describe, expect, it } from 'vitest';
import { RatesFromSchema } from './shared.ts';

const SHA = 'a'.repeat(64);

describe('RatesFromSchema (S37 R6, R9)', () => {
  it.each(['cx-digest', 'trade-exchange'] as const)('accepts the fallback source %s', (source) => {
    expect(RatesFromSchema.safeParse({ source, downloadedMs: 1, bodySha256: SHA }).success).toBe(
      true,
    );
  });

  it('accepts S8 archived and held runs unchanged', () => {
    expect(
      RatesFromSchema.safeParse({
        source: 'archived',
        downloadedMs: 1,
        bodySha256: SHA,
        overviewId: 3,
      }).success,
    ).toBe(true);
    expect(
      RatesFromSchema.safeParse({ source: 'held', downloadedMs: 1, bodySha256: SHA }).success,
    ).toBe(true);
  });

  it('refuses a source no spec names', () => {
    expect(
      RatesFromSchema.safeParse({ source: 'guess', downloadedMs: 1, bodySha256: SHA }).success,
    ).toBe(false);
  });
});
