// TS-TOOL-12: reads `pnpm audit --json` on stdin and fails on a high or critical advisory, naming the package and its fixed version.
// Usage: pnpm audit --json | node scripts/dependency-audit.mjs (the root script `test:dependency-audit`). Exit 0 no high
// or critical advisory (lower ones are listed), 1 one or more, 2 did not run: no JSON report on stdin, which is what pnpm
// writes when the registry is unreachable (ERR_PNPM_AUDIT_BAD_RESPONSE on its stderr). An offline machine is never a pass.
import console from 'node:console';
import { resolve } from 'node:path';
import process from 'node:process';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { parseJsonText } from '../packages/contracts/src/json.ts';

// The npm audit schema's severities, lower case: any other spelling is a report this wrapper cannot read.
const SEVERITIES = Object.freeze(['info', 'low', 'moderate', 'high', 'critical']);
const FAILING = Object.freeze(['critical', 'high']);

/** @typedef {{ readonly exit: 0 | 1 | 2, readonly lines: readonly string[] }} Verdict */
/** @typedef {{ readonly name: string, readonly severity: string, readonly title: string, readonly patched: string, readonly ghsa: string, readonly versions: readonly string[] }} Advisory */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {unknown} v @returns {string | undefined} */
const str = (v) => (typeof v === 'string' ? v : undefined);

/** One advisory of the report, or undefined when a field the verdict prints is missing. @param {unknown} raw @returns {Advisory | undefined} */
const toAdvisory = (raw) => {
  if (!isRecord(raw)) {
    return undefined;
  }
  const [name, severity, title] = ['module_name', 'severity', 'title'].map((k) => str(raw[k]));
  // An advisory with no fix yet carries `patched_versions: null` (vue-i18n =10.0.8, 11.12.2026).
  const patched = raw['patched_versions'] === null ? '' : str(raw['patched_versions']);
  if (
    name === undefined ||
    severity === undefined ||
    title === undefined ||
    patched === undefined
  ) {
    return undefined;
  }
  const findings = Array.isArray(raw['findings']) ? raw['findings'] : [];
  const versions = findings.flatMap((f) =>
    isRecord(f) && typeof f['version'] === 'string' ? [f['version']] : [],
  );
  return {
    name,
    severity,
    title,
    patched,
    ghsa: str(raw['github_advisory_id']) ?? 'no GHSA id',
    versions,
  };
};

/** The high plus critical count of `metadata.vulnerabilities`; 0 when the report carries none. @param {unknown} metadata */
const failingCount = (metadata) => {
  const counts = isRecord(metadata) ? metadata['vulnerabilities'] : undefined;
  if (!isRecord(counts)) {
    return 0;
  }
  return FAILING.reduce((sum, s) => sum + (typeof counts[s] === 'number' ? counts[s] : 0), 0);
};

/** @param {Advisory} a */
const describe = (a) => {
  const installed = [...new Set(a.versions)].join(', ');
  const fixed = a.patched.trim() === '' ? 'no fixed version' : `fixed in ${a.patched}`;
  return `${a.severity}: ${a.name} ${installed}: ${a.title}; ${fixed} (${a.ghsa})`;
};

/** @param {string} why @returns {Verdict} */
const didNotRun = (why) => ({ exit: 2, lines: [`dependency-audit: did not run: ${why}`] });

/**
 * The verdict on the text `pnpm audit --json` wrote to stdout.
 * @param {string} report
 * @returns {Verdict}
 */
export const auditVerdict = (report) => {
  const json = parseJsonText(report);
  if (!json.ok) {
    return didNotRun('pnpm audit wrote no JSON report (registry unreachable? see its error above)');
  }
  const parsed = json.value;
  if (!isRecord(parsed) || !isRecord(parsed['advisories'])) {
    return didNotRun('the pnpm audit report holds no advisories object');
  }
  const raw = Object.values(parsed['advisories']);
  const advisories = raw.map(toAdvisory).filter((a) => a !== undefined);
  if (advisories.length !== raw.length) {
    return didNotRun('an advisory lacks its module_name, severity, title or patched_versions');
  }
  const unknown = advisories.find((a) => !SEVERITIES.includes(a.severity));
  if (unknown !== undefined) {
    return didNotRun(`an advisory has the unknown severity "${unknown.severity}"`);
  }
  const failing = advisories.filter((a) => FAILING.includes(a.severity));
  const counted = failingCount(parsed['metadata']);
  if (counted > 0 && failing.length === 0) {
    return didNotRun(
      `metadata.vulnerabilities counts ${String(counted)} high or critical, the advisory list holds 0`,
    );
  }
  const lower = advisories.filter((a) => !FAILING.includes(a.severity));
  const lines = [...failing.map(describe), ...lower.map(describe)];
  return failing.length > 0
    ? {
        exit: 1,
        lines: [
          ...lines,
          `dependency-audit: FAIL, ${String(failing.length)} high or critical advisories`,
        ],
      }
    : {
        exit: 0,
        lines: [...lines, `dependency-audit: PASS, ${String(lower.length)} advisories below high`],
      };
};
if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const verdict = auditVerdict(await text(process.stdin));
  for (const line of verdict.lines) {
    console.log(line);
  }
  process.exitCode = verdict.exit;
}
