// @layer unit. S10 R1, R20, R21: the worker row, the runs query and the two job answers parse strict and refuse their mutations at their paths.
import { describe, expect, it } from 'vitest';
import {
  jobRunRowCase,
  jobRunsAnswerCase,
  jobRunsQueryCase,
  jobsAnswerCase,
  workerRowCase,
} from '../../fixtures/jobs.cases.ts';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';
import { parseWith } from '../common/parse.ts';
import { JobRunsQuerySchema } from './index.ts';
const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

const query = (raw: unknown): unknown => {
  const parsed = parseWith(JobRunsQuerySchema, 'JobRunsQuery', raw);
  return parsed.ok ? parsed.value : 'refused';
};

describe('jobs contracts', () => {
  it('a worker row parses with kind in-process and progress null, kind child and progress 2/3, and refuses kind other, a negative n and a missing kind or progress', () => {
    expect(verdicts(workerRowCase)).toEqual({
      'fixture:in-process': true,
      'fixture:child': true,
      'mutation:kind "other"': true,
      'mutation:progress.n -1': true,
      'mutation:progress.m 1.5': true,
      'mutation:progress.extra 1': true,
      'mutation:delete kind': true,
      'mutation:delete progress': true,
      'mutation:extra 1': true,
    });
  });

  it('the runs query takes limit 1 to 100 default 20 and before an id, refuses limit 0, limit 101 and an unknown key', () => {
    expect(query({})).toEqual({ limit: 20 });
    expect(query({ limit: '1' })).toEqual({ limit: 1 });
    expect(query({ limit: '100', before: '6' })).toEqual({ limit: 100, before: 6 });
    expect(query({ limit: '0' })).toBe('refused');
    expect(query({ limit: '101' })).toBe('refused');
    expect(query({ x: '1' })).toBe('refused');
    expect(verdicts(jobRunsQueryCase)).toEqual({
      'fixture:query': true,
      'mutation:limit "0"': true,
      'mutation:limit "101"': true,
      'mutation:limit "x"': true,
      'mutation:before "0"': true,
      'mutation:x "1"': true,
    });
  });

  it('jobs-answer.json and runs-answer.json parse and a run row with an unknown outcome or stopped_by fails', () => {
    expect({ ...verdicts(jobsAnswerCase), ...verdicts(jobRunsAnswerCase) }).toEqual({
      'fixture:jobs': true,
      'mutation:ok false': true,
      'mutation:delete jobs': true,
      'mutation:jobs.1.last.stoppedBy "crash"': true,
      'mutation:extra 1': true,
      'fixture:runs': true,
      'mutation:runs.0.outcome "bogus"': true,
    });
    const rows = verdicts(jobRunRowCase);
    expect(rows['fixture:changed']).toBe(true);
    expect(rows['fixture:yielded']).toBe(true);
    expect(rows['mutation:outcome "unchanged"']).toBe(true);
    expect(rows['mutation:stoppedBy "crash"']).toBe(true);
    expect(Object.values(rows).every(Boolean)).toBe(true);
  });
});
