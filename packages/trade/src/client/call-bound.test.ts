// @layer unit. The contracts' click-call bound the overlay times its /trade2/* hop by is the bank's and the client's own sum (in-game 01.11 D4).
import { TRADE2_CLICK_CALL_BOUND_MS } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { PASS_RESOLUTION_BOUND_MS, WAIT_BOUND_MS } from '../bank/constants.ts';
import { REQUEST_TIMEOUT_MS } from './send.ts';
import { APPEND_TIMEOUT_MS } from './state.ts';

describe('trade2 click-call bound', () => {
  it('equals the wait bound, the pass resolution bound, the request timeout and the archive append timeout added up', () => {
    expect(TRADE2_CLICK_CALL_BOUND_MS).toBe(
      WAIT_BOUND_MS + PASS_RESOLUTION_BOUND_MS + REQUEST_TIMEOUT_MS + APPEND_TIMEOUT_MS,
    );
  });
});
