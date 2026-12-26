// The overlay simulator's entry point. Usage: node apps/overlay/sim/run.ts [--scenario <name> | --host | --all]
// [--repo <dir>] [--out <dir>] [--list]. Default --host (no window shown, no key sent). Desktop scenarios run only with
// EW_SIM_ISOLATED=1 (inside Windows Sandbox: run-sandbox.ts). Exit 0 every check passed, 1 a check failed, 2 did not run.
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { pathTitle, pathVerdicts, type Report } from './report.ts';
import { SCENARIOS, scenarioNamed, type Scenario } from './scenarios.ts';
import { runScenario } from './simulator.ts';

const EXIT = { pass: 0, fail: 1, 'did-not-run': 2, refused: 2 } as const;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const choose = (values: { scenario?: string; all?: boolean }): readonly Scenario[] | null => {
  if (values.scenario !== undefined) {
    const found = scenarioNamed(values.scenario);
    return found === undefined ? null : [found];
  }
  return values.all === true ? SCENARIOS : SCENARIOS.filter((s) => !s.desktop);
};

const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      scenario: { type: 'string' },
      host: { type: 'boolean' },
      all: { type: 'boolean' },
      list: { type: 'boolean' },
      repo: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (values.list === true) {
    listScenarios();
    return 0;
  }
  const chosen = choose(values);
  if (chosen === null) {
    say(`unknown scenario ${String(values.scenario)}: --list names them`);
    return 2;
  }
  const repo = resolve(values.repo ?? join(import.meta.dirname, '..', '..', '..'));
  const out = resolve(values.out ?? join(repo, '.build', 'sim'));
  const reports: Report[] = [];
  for (const s of chosen) {
    const report = await runScenario(s, {
      repo,
      out: join(out, s.name),
      spawn: (cmd, args, opts) => spawn(cmd, args, { ...opts, windowsHide: true }),
      // eslint-disable-next-line no-restricted-properties -- the entry hands the environment down once: the isolation flag and the children's PATH
      env: process.env,
    });
    reports.push(report);
    printReport(report);
  }
  printPaths(reports);
  return Math.max(...reports.map((r) => EXIT[r.verdict]));
};

const listScenarios = (): void => {
  for (const s of SCENARIOS) {
    say(`${s.name}\t${s.desktop ? 'desktop' : 'host'}\tpaths ${s.proves.join(',')}\t${s.summary}`);
  }
};

const printReport = (report: Report): void => {
  say(`${report.scenario}: ${report.verdict} - ${report.reason}`);
  for (const c of report.checks) {
    say(`  ${c.pass ? 'ok  ' : 'FAIL'} [${c.paths.join(',')}] ${c.name}: ${c.detail}`);
  }
};

const printPaths = (reports: readonly Report[]): void => {
  for (const v of pathVerdicts(reports)) {
    say(
      `path ${String(v.path)} ${v.proven ? 'PROVEN' : 'NOT PROVEN'} - ${pathTitle(v.path)}: ${v.why}`,
    );
  }
};

// eslint-disable-next-line no-restricted-syntax -- the CLI entry runs main once, at load
main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    say(String(error instanceof Error ? error.stack : error));
    process.exitCode = 2;
  },
);
