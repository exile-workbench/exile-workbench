// @layer unit. TS-MOD-24: ApiError is one strict object, a stack member or a stack inside details fails, a plain error passes.
import { describe, expect, it } from 'vitest';
import { apiErrorCase } from '../../fixtures/error.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseApiError } from './api-error.ts';

describe('ApiError', () => {
  it('the fixtures pass and every mutation row fails at its path', () => {
    const rows = runCase(apiErrorCase);

    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.map((row) => `${row.row}:${row.label}`)).toContain('mutation:stack member');
  });

  it('a 500 body with a stack, an unknown member or a code outside the list is refused', () => {
    const base = { code: 'internal_error', message: 'the daemon failed to answer' };

    expect(parseApiError(base).ok).toBe(true);
    expect(parseApiError({ ...base, stack: 'Error: x\n at y' }).ok).toBe(false);
    expect(parseApiError({ ...base, extra: 1 }).ok).toBe(false);
    expect(parseApiError({ ...base, details: { stack: 'x' } }).ok).toBe(false);
    expect(parseApiError({ ...base, code: 'FST_ERR_X' }).ok).toBe(false);
  });

  it('code conflict with details job and reason parses and an unknown code still fails', () => {
    const conflict = {
      code: 'conflict',
      message: 'the job cannot do that now',
      details: { job: 'backup', reason: 'job.running' },
    };

    expect(parseApiError(conflict)).toEqual({ ok: true, value: conflict });
    expect(parseApiError({ ...conflict, code: 'conflicted' }).ok).toBe(false);
    expect(
      runCase(apiErrorCase).map((row) => `${row.row}:${row.label}:${String(row.passed)}`),
    ).toEqual(
      expect.arrayContaining(['fixture:conflict:true', 'mutation:conflict reason number:true']),
    );
  });
});
