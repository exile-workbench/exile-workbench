// @layer unit. TS-SHAPE-24: the scan's total clone count, read from jscpd's JSON report, against the ceiling that only goes down: over fails, equal passes, under passes and asks to lower the ceiling, an unreadable report or a failed jscpd run did not run.
import { describe, expect, it } from 'vitest';
import { MAX_CLONES, reportClones, scanVerdict } from './duplication-scan.mjs';

const ran = (code: number | null, error?: string) => ({ code, stderr: 'jscpd said this', error });
const report = (clones: number): string =>
  JSON.stringify({ statistics: { total: { clones, percentage: 4.8 } }, duplicates: [] });

describe('duplication-scan', () => {
  it('reads the total clone count of a jscpd JSON report, undefined when it is not one', () => {
    expect(reportClones(report(17))).toBe(17);
    expect(reportClones('{not json')).toBeUndefined();
    expect(reportClones('{"statistics":{}}')).toBeUndefined();
    expect(reportClones('{"statistics":{"total":{"clones":"7"}}}')).toBeUndefined();
  });

  it('a count over the ceiling fails, naming the count, the ceiling and the fix', () => {
    expect(scanVerdict(ran(0), report(MAX_CLONES + 1))).toEqual({
      exit: 1,
      lines: [
        `duplication-scan: FAIL, ${String(MAX_CLONES + 1)} clones, over the ceiling ${String(MAX_CLONES)}. Fix: remove a clone or reuse a helper; the ceiling only goes down`,
      ],
    });
  });

  it('a count equal to the ceiling passes', () => {
    expect(scanVerdict(ran(0), report(MAX_CLONES))).toEqual({
      exit: 0,
      lines: [
        `duplication-scan: PASS, ${String(MAX_CLONES)} clones, ceiling ${String(MAX_CLONES)}`,
      ],
    });
  });

  it('a count under the ceiling passes and asks to lower the constant, editing nothing', () => {
    expect(scanVerdict(ran(0), report(MAX_CLONES - 3))).toEqual({
      exit: 0,
      lines: [
        `duplication-scan: PASS, ${String(MAX_CLONES - 3)} clones, ceiling ${String(MAX_CLONES)}`,
        `duplication-scan: lower MAX_CLONES in scripts/duplication-scan.mjs to ${String(MAX_CLONES - 3)}`,
      ],
    });
  });

  it('an unreadable or missing report, a jscpd exit other than 0 or a spawn error: did not run, exit 2', () => {
    expect(scanVerdict(ran(0), '{not json')).toEqual({
      exit: 2,
      lines: [
        'duplication-scan: did not run: the jscpd JSON report holds no statistics.total.clones',
      ],
    });
    expect(scanVerdict(ran(0), undefined).exit).toBe(2);
    expect(scanVerdict(ran(1), report(1))).toEqual({
      exit: 2,
      lines: ['duplication-scan: did not run: jscpd exit 1: jscpd said this'],
    });
    expect(scanVerdict(ran(null, 'spawn ENOENT'), report(1)).exit).toBe(2);
  });
});
