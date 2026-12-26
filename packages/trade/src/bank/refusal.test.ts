// @layer unit. Refusals (R19): AC33 the client text rounds half away from zero, and retryAfterMs is an integer >= 0.
import { describe, expect, it } from 'vitest';
import { refusalText, refuse } from './refusal.ts';

describe('refusal', () => {
  it('6500 ms reads Retry after 7 seconds and 6499 ms reads Retry after 6 seconds', () => {
    expect(refusalText(6500)).toBe('Retry after 7 seconds');
    expect(refusalText(6499)).toBe('Retry after 6 seconds');
  });

  it('carries an integer retryAfterMs of at least 0', () => {
    expect(refuse('background-wait', 1499.2)).toEqual({
      kind: 'refused',
      reason: 'background-wait',
      retryAfterMs: 1500,
    });
    expect(refuse('gated', -20).retryAfterMs).toBe(0);
    expect(refusalText(0)).toBe('Retry after 0 seconds');
  });
});
