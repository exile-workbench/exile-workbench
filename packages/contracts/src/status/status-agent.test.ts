// @layer unit. S34 R10 / AC10: Status.agent is the strict six-member counter shape, and a status without it still parses.
import { describe, expect, it } from 'vitest';
import { m1Status } from '../../fixtures/m1-status.ts';
import { parseStatus } from './status.ts';

describe('Status.agent', () => {
  it('the six-member agent parses with cap and fetchCap null, a seventh member refuses, and a status without agent still parses', () => {
    const status = m1Status();
    const agent = {
      searchesThisHour: 3,
      fetchesThisHour: 5,
      cap: null,
      fetchCap: null,
      characterCallsThisHour: 0,
      characterCap: 20,
    };
    expect(status['agent']).toBeUndefined();
    expect(parseStatus(status).ok).toBe(true);
    expect(parseStatus({ ...status, agent }).ok).toBe(true);
    expect(parseStatus({ ...status, agent: { ...agent, egress: [] } }).ok).toBe(false);
    expect(parseStatus({ ...status, agent: { ...agent, cap: 8 } }).ok).toBe(false);
    expect(parseStatus({ ...status, agent: { searchesThisHour: 3, fetchesThisHour: 5 } }).ok).toBe(
      false,
    );
    expect(parseStatus({ ...status, agent: { ...agent, characterCallsThisHour: -1 } }).ok).toBe(
      false,
    );
  });
});
