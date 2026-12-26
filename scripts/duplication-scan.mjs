// TS-SHAPE-24: jscpd over the repo (`.jscpd.json`, minTokens 50), its total clone count read from its JSON report and held
// to MAX_CLONES, a ceiling that only goes down. Exports MAX_CLONES, reportClones, scanVerdict.
// Usage: node scripts/duplication-scan.mjs [--root <dir>] (the root script `test:duplication-scan` and the gate's
// `duplication-scan` leg). Exit 0 at or under the ceiling (under: a line asks to lower it), 1 over it, 2 did not run
// (no config, a jscpd exit other than 0, a report it cannot read).
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { parseJsonText } from '../packages/contracts/src/json.ts';

/** The repo's clone count, lowered 24.12.2026 to 1156 (the PoB leg test starts its child as the gate fixtures do), to 1157 (the pricing tests share one context and one stat builder), 23.12.2026 to 1166 (the overlay route tests share one client on the fake daemon), 19.12.2026 to 1170 on wt/s48 (the plugin tests' fakes and temp folders reused), 13.12.2026 to 1215 as measured on wt/x-p1text, to 1219 when both games' quick widgets became one shell (wt/x-quick1), 11.12.2026 to 1221 when the paid-ask tests took the rig's one belt input (wt/x-maint), 1222 before when the tests' inline microtask-flush loops became the shared flush (1223 on the merge of wt/x-facts1211 into wt/x-linewarn, set at 1224 on wt/x-testtool a3c18f54). Lower it when clones go; never raise it. */
export const MAX_CLONES = 1156;

const TOOLS_ROOT = fileURLToPath(new URL('../', import.meta.url));
const JSCPD = join(TOOLS_ROOT, 'node_modules', 'jscpd', 'run-jscpd.js');
const CONFIG = '.jscpd.json';
const REPORT = 'jscpd-report.json';
const SCAN_TIMEOUT_MS = 120_000;

/** @typedef {{ readonly code: number | null, readonly stderr: string, readonly error: string | undefined }} Run */
/** @typedef {{ readonly exit: 0 | 1 | 2, readonly lines: readonly string[] }} Verdict */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `statistics.total.clones` of a jscpd JSON report, undefined when the text is not one. @param {string} text */
export const reportClones = (text) => {
  const json = parseJsonText(text);
  const stats = json.ok && isRecord(json.value) ? json.value['statistics'] : undefined;
  const total = isRecord(stats) ? stats['total'] : undefined;
  const clones = isRecord(total) ? total['clones'] : undefined;
  return typeof clones === 'number' ? clones : undefined;
};

/** @param {string} why @returns {Verdict} */
const didNotRun = (why) => ({ exit: 2, lines: [`duplication-scan: did not run: ${why}`] });

/**
 * The verdict on one jscpd run and the JSON report it wrote.
 * @param {Run} r @param {string | undefined} report the report's text, undefined when jscpd wrote none
 * @returns {Verdict}
 */
export const scanVerdict = (r, report) => {
  if (r.error !== undefined || r.code !== 0) {
    return didNotRun(
      `jscpd exit ${String(r.code)}: ${[r.error ?? '', r.stderr].join(' ').trim().slice(0, 400)}`,
    );
  }
  const clones = report === undefined ? undefined : reportClones(report);
  if (clones === undefined) {
    return didNotRun('the jscpd JSON report holds no statistics.total.clones');
  }
  const at = `${String(clones)} clones`;
  const ceiling = String(MAX_CLONES);
  if (clones > MAX_CLONES) {
    return {
      exit: 1,
      lines: [
        `duplication-scan: FAIL, ${at}, over the ceiling ${ceiling}. Fix: remove a clone or reuse a helper; the ceiling only goes down`,
      ],
    };
  }
  const pass = `duplication-scan: PASS, ${at}, ceiling ${ceiling}`;
  return clones < MAX_CLONES
    ? {
        exit: 0,
        lines: [
          pass,
          `duplication-scan: lower MAX_CLONES in scripts/duplication-scan.mjs to ${String(clones)}`,
        ],
      }
    : { exit: 0, lines: [pass] };
};

/** One jscpd run in `root` (its `.jscpd.json`), the JSON report written to a temp folder and read back. @param {string} root */
const scan = (root) => {
  const out = mkdtempSync(join(tmpdir(), 'ew-jscpd-'));
  try {
    const r = spawnSync(
      process.execPath,
      [JSCPD, '--no-colors', '--silent', '--reporters', 'json', '--output', out],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: SCAN_TIMEOUT_MS },
    );
    const file = join(out, REPORT);
    return scanVerdict(
      { code: r.status, stderr: r.stderr, error: r.error?.message },
      existsSync(file) ? readFileSync(file, 'utf8') : undefined,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const { values } = parseArgs({ options: { root: { type: 'string', default: TOOLS_ROOT } } });
  const root = resolve(values.root);
  const verdict = existsSync(join(root, CONFIG)) ? scan(root) : didNotRun(`${CONFIG} is missing`);
  for (const line of verdict.lines) {
    console.log(line);
  }
  process.exitCode = verdict.exit;
}
