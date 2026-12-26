// @layer unit. The core's trace ids (R32 incidents): bounded per origin and per identity (review round 3).
import { describe, expect, it } from 'vitest';
import { TRACE_ORIGINS_KEPT } from './constants.ts';
import { TraceIds } from './trace-ids.ts';

const grant = (origin: string, identity = 'own') =>
  ({ identity, family: 'search', origin }) as const;

describe('trace ids', () => {
  it('a caller naming a new origin on each of 1000 grants leaves the identity at most TRACE_ORIGINS_KEPT keys, the newest kept and another identity untouched', () => {
    const traces = new TraceIds();
    traces.granted(grant('other-identity', 'a-1'));
    for (let n = 0; n < 1000; n += 1) {
      traces.granted(grant(`route-${String(n)}`));
    }
    expect(traces.keysOf('own')).toBe(TRACE_ORIGINS_KEPT);
    expect(traces.take(grant('route-999'))).toBe('bank-1001');
    expect(traces.take(grant('route-0'))).toBe('bank-1002');
    expect(traces.take(grant('other-identity', 'a-1'))).toBe('bank-1');
  });
});
