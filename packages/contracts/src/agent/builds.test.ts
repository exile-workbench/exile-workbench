// @layer unit. S35 R13, R14: the builds query fills its defaults and refuses out-of-range members, and every fixture answer parses.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import {
  AgentBuildsAnswerSchema,
  AgentBuildsQuerySchema,
  AgentBuildsSummaryAnswerSchema,
} from './builds.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fixture = (): Readonly<Record<string, unknown>> => {
  const parsed = parseJsonText(readFixture('packages/contracts/fixtures/agent/agent-builds.json'));
  if (!parsed.ok || !isRecord(parsed.value)) {
    throw new Error('agent-builds.json is not an object');
  }
  return parsed.value;
};

/** A copy of `value` without `key`. */
const without = (value: unknown, key: string): Record<string, unknown> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) : {};

const query = (text: string): unknown =>
  AgentBuildsQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(text.slice(1)))).data;

describe('agent builds', () => {
  it('every fixture ask parses with its defaults, limit 501, minLevel 0, no game and a league member refuse', () => {
    const builds = fixture();
    expect(query(String(builds['request']))).toEqual({
      game: 'poe2',
      limit: 50,
      offset: 0,
      includePob: false,
    });
    expect(query(String(builds['accountRequest']))).toEqual({
      game: 'poe2',
      account: 'Account1#0001',
      name: 'Character3',
      limit: 50,
      offset: 0,
      includePob: true,
    });
    expect(query(String(builds['levelRequest']))).toMatchObject({ minLevel: 85, maxLevel: 96 });
    for (const bad of [
      '?game=poe2&limit=501',
      '?game=poe2&minLevel=0',
      '',
      '?game=poe2&league=Standard',
      '?game=poe2&includePob=yes',
    ]) {
      expect(query(bad), bad).toBeUndefined();
    }
  });

  it('every list and summary answer parses, a row without pob under includePob refuses, and a run may name its league', () => {
    const builds = fixture();
    const lists = Object.keys(builds).filter(
      (k) => /^(response|\w+Response)$/u.test(k) && !k.toLowerCase().includes('summary'),
    );
    expect(lists).toHaveLength(8);
    for (const key of lists) {
      expect(AgentBuildsAnswerSchema.safeParse(builds[key]).success, key).toBe(true);
    }
    const pob = builds['pobResponse'];
    const rows = isRecord(pob) && Array.isArray(pob['rows']) ? pob['rows'] : [];
    const row: unknown = rows[0];
    const withoutPob = without(row, 'pob');
    expect(
      AgentBuildsAnswerSchema.safeParse({
        ...without(pob, 'rows'),
        rows: [withoutPob],
      }).error?.issues.map((i) => i.path),
    ).toEqual([['rows', 0, 'pob']]);

    const summary = builds['summaryResponse'];
    expect(AgentBuildsSummaryAnswerSchema.safeParse(summary).success).toBe(true);
    expect(AgentBuildsSummaryAnswerSchema.safeParse(builds['emptySummaryResponse']).success).toBe(
      true,
    );
    const latestRun = isRecord(summary) ? summary['latestRun'] : undefined;
    const otherLeague = {
      ...(isRecord(summary) ? summary : {}),
      snapshot: null,
      latestRun: { ...(isRecord(latestRun) ? latestRun : {}), league: 'Standard' },
    };
    expect(AgentBuildsSummaryAnswerSchema.safeParse(otherLeague).success).toBe(true);
  });
});
