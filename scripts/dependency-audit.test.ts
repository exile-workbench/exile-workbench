// @layer unit. TS-TOOL-12: the verdict on a recorded `pnpm audit --json` answer: a high advisory fails naming the package and its fixed version, a moderate one passes, no report (registry unreachable) did not run.
import { describe, expect, it } from 'vitest';
import { readFixture } from '../packages/config/testing/index.ts';
import { auditVerdict } from './dependency-audit.mjs';

const recorded = (name: string): string =>
  readFixture(`scripts/fixtures/dependency-audit/${name}.json`);

describe('dependency-audit', () => {
  it('a high advisory fails with exit 1, naming the package, its installed version and the fixed version', () => {
    const verdict = auditVerdict(recorded('high'));

    expect(verdict.exit).toBe(1);
    expect(verdict.lines).toEqual([
      'high: builder-util-runtime 9.5.1: electron-updater: Cross-origin redirect leaks `PRIVATE-TOKEN` and mixed-case `Authorization` credentials in `builder-util-runtime`; fixed in >=9.7.0 (GHSA-p2f4-r6v6-j797)',
      'moderate: minimatch 10.2.6: minimatch has potential denial of service via globparts amplification; fixed in >=11.0.1 (GHSA-g3hv-75wg-m249)',
      'dependency-audit: FAIL, 1 high or critical advisories',
    ]);
  });

  it('a critical advisory with no fixed version fails and says so', () => {
    const report = recorded('high')
      .replace('"severity": "high"', '"severity": "critical"')
      .replace('"patched_versions": ">=9.7.0"', '"patched_versions": null');

    const verdict = auditVerdict(report);

    expect(verdict.exit).toBe(1);
    expect(verdict.lines[0]).toMatch(
      /^critical: builder-util-runtime 9\.5\.1: .*; no fixed version \(GHSA-p2f4-r6v6-j797\)$/u,
    );
  });

  it('only a moderate advisory passes with exit 0 and still lists it', () => {
    const verdict = auditVerdict(recorded('moderate'));

    expect(verdict.exit).toBe(0);
    expect(verdict.lines).toEqual([
      'moderate: minimatch 10.2.6: minimatch has potential denial of service via globparts amplification; fixed in >=11.0.1 (GHSA-g3hv-75wg-m249)',
      'dependency-audit: PASS, 1 advisories below high',
    ]);
  });

  it('no JSON on stdin (pnpm could not reach the registry) did not run: exit 2, never a pass', () => {
    expect(auditVerdict('')).toEqual({
      exit: 2,
      lines: [
        'dependency-audit: did not run: pnpm audit wrote no JSON report (registry unreachable? see its error above)',
      ],
    });
  });

  it('a severity outside info, low, moderate, high and critical (its spelling exact) did not run, never a pass', () => {
    const verdict = auditVerdict(
      recorded('moderate').replace('"severity": "moderate"', '"severity": "Moderate"'),
    );

    expect(verdict).toEqual({
      exit: 2,
      lines: ['dependency-audit: did not run: an advisory has the unknown severity "Moderate"'],
    });
  });

  it('metadata counting a high advisory beside a list that holds none did not run', () => {
    const verdict = auditVerdict(recorded('moderate').replace('"high": 0', '"high": 1'));

    expect(verdict).toEqual({
      exit: 2,
      lines: [
        'dependency-audit: did not run: metadata.vulnerabilities counts 1 high or critical, the advisory list holds 0',
      ],
    });
  });

  it('a JSON answer with no advisories object, or an advisory it cannot read, did not run', () => {
    expect(auditVerdict('{"error":{"code":"ERR_PNPM_AUDIT_BAD_RESPONSE"}}').exit).toBe(2);
    expect(auditVerdict('{"advisories":{"1":{"module_name":"x"}}}').exit).toBe(2);
  });
});
