// @layer unit. S43 R15, R20, R52: the build-site door's query, answer and refusals over the hand-written fixture, and each of its codes is one a command can answer.
import { describe, expect, it } from 'vitest';
import { agentBuildSiteCases, BUILD_SITE_CODES } from '../../fixtures/agent-build-site.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { PobRunAnswerSchema } from '../pob/pob.ts';
import { AgentBuildSiteRefusalSchema } from './build-site.ts';

describe('the build-site door', () => {
  it('takes each fixture and refuses every broken value at its path', () => {
    const rows = agentBuildSiteCases.flatMap(runCase);

    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.filter((row) => row.row === 'fixture')).toHaveLength(3 + BUILD_SITE_CODES.length);
  });

  it.each(BUILD_SITE_CODES)('its refusal %s goes on as the answer of a command', (code) => {
    const refusal = { ok: false, code, message: 'no build came', retryAfterS: 60 };
    const { retryAfterS, ...answer } = refusal;

    expect(retryAfterS).toBe(60);
    expect(AgentBuildSiteRefusalSchema.parse(refusal)).toEqual(refusal);
    expect(PobRunAnswerSchema.parse(answer)).toEqual(answer);
  });

  it('names its wait only where there is one', () => {
    const refusal = (code: string) => ({ ok: false, code, message: 'no build came' });

    expect(AgentBuildSiteRefusalSchema.safeParse(refusal('site-down')).success).toBe(true);
    expect(AgentBuildSiteRefusalSchema.safeParse(refusal('site-wait')).success).toBe(false);
  });
});
