// @layer unit. S8 Task 10 (R32, AC37): a ready view projects onto S1's AgentRatesAnswer, a missing view answers null.
import { readFixture } from '@exile-workbench/config/testing';
import { AgentRatesAnswerSchema, type NinjaPriceTable } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parsed, passView } from '../testing/ninja-pass.ts';
import { toAgentRates } from './agent-rates.ts';

const AGENT_RATES = 'packages/contracts/fixtures/agent/agent-rates-poe2.json';
const agentFixture = () =>
  parsed(
    readFixture(AGENT_RATES),
    z.strictObject({
      comment: z.string(),
      league: z.string(),
      overviewTs: z.int(),
      overviewId: z.int(),
      response: z.json(),
    }),
    'AgentRatesFixture',
  );

const viewOf = passView;

describe('agent rates', () => {
  it('the pass agent-rates-poe2.json describes (stamped 1786000000000, overviewId 7) projects equal to its response, a missing view answers null', () => {
    const fixture = agentFixture();
    expect(fixture.overviewTs).toBe(1_786_000_000_000);
    expect(fixture.overviewId).toBe(7);
    const view = viewOf(fixture.league, {
      id: fixture.overviewId,
      firstDownloadMs: fixture.overviewTs,
    });
    const answer = toAgentRates(view);
    expect(answer).toStrictEqual(fixture.response);
    // Byte for byte: the same members in the same order.
    expect(JSON.stringify(answer)).toBe(JSON.stringify(fixture.response));
    expect(AgentRatesAnswerSchema.safeParse(answer).success).toBe(true);

    const missing = viewOf(fixture.league, null);
    expect(missing.kind).toBe('missing');
    expect(toAgentRates(missing)).toBeNull();
  });

  it('rates keys come out ordinal-sorted whatever order the table holds them in', () => {
    const view = viewOf('Forbidden Rites', { id: 1, firstDownloadMs: 1_000_000 });
    if (view.kind !== 'ready') {
      throw new Error('the view is not ready');
    }
    const byTradeId: NinjaPriceTable['byTradeId'] = Object.fromEntries(
      Object.entries(view.table.byTradeId).toReversed(),
    );
    const answer = toAgentRates({ ...view, table: { ...view.table, byTradeId } });
    expect(Object.keys(answer?.rates ?? {})).toEqual([
      'alch',
      'chaos',
      'divine',
      'exalted',
      'yuguls-orb-of-sacrifice',
    ]);
  });
});
