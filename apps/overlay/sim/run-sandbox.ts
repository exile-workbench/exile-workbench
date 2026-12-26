// The host launcher of the isolated run. Usage: node apps/overlay/sim/run-sandbox.ts [--repo <dir>] [--out <dir>]
// [--i-asked-the-owner] [--timeout-min <n>]. Writes ew-sim.wsb and logon.cmd into --out (default .build/sim-sandbox) and
// stops there (exit 2, did not run) unless --i-asked-the-owner: then it opens Windows Sandbox minimized and not activated
// (sandbox-start.ps1), waits for exit-code.txt and prints PROVEN / NOT PROVEN per path from the reports. On a timeout or
// Ctrl+C it ends the minimizer and every WindowsSandbox* process that appeared after its start, by PID tree.
// Exit 0 every path proven, 1 one is not, 2 did not run.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { parseJson } from '@exile-workbench/contracts';
import { createClock } from '../src/adapters/clock.ts';
import { systemProcesses } from '../src/main/old-overlay.ts';
import { killTree } from './processes.ts';
import { pathTitle, pathVerdicts, ReportSchema, type Report } from './report.ts';
import { EXIT_FILE, LOGON_FILE, logonScript, RUNS_DIR, wsbConfig } from './sandbox.ts';

const SANDBOX_EXE = 'C:\\Windows\\System32\\WindowsSandbox.exe';
// pwsh from PATH: its install folder differs per machine (MSI, Store alias).
const PWSH = 'pwsh';
const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';
const WSB_FILE = 'ew-sim.wsb';
const SANDBOX_IMAGE = /^"(WindowsSandbox[^"]*)","(\d+)"/iu;
const POLL_MS = 1000;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const readReports = (runs: string): Report[] =>
  (existsSync(runs) ? readdirSync(runs) : []).flatMap((name) => {
    const file = join(runs, name, 'report.json');
    if (!existsSync(file)) {
      return [];
    }
    const parsed = parseJson(readFileSync(file, 'utf8'), ReportSchema, file);
    return parsed.ok ? [parsed.value] : [];
  });

/** The pids of every WindowsSandbox* process now, from the real tasklist. */
const sandboxPids = async (): Promise<ReadonlySet<string>> => {
  const list = await systemProcesses();
  const rows = list.ok ? list.value.split(/\r?\n/u) : [];
  return new Set(rows.flatMap((row) => SANDBOX_IMAGE.exec(row.trim())?.[2] ?? []));
};

/** Opens the sandbox minimized and not activated, kept minimized for the whole run (sandbox-start.ps1). */
const startMinimized = (wsb: string, minutes: number): ChildProcess => {
  const starter = spawn(
    // lift-verified 2026-10-30 sonarjs/no-os-command-from-path fires without it
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- pwsh's install folder differs per machine (MSI, Store alias)
    PWSH,
    [
      '-NoProfile',
      '-File',
      join(import.meta.dirname, 'sandbox-start.ps1'),
      '-Wsb',
      wsb,
      '-WatchSeconds',
      String(minutes * 60),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  starter.on('error', (error) => {
    say(`sandbox-start: could not start pwsh: ${error.message}`);
  });
  for (const stream of [starter.stdout, starter.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      say(`sandbox-start: ${text.trim()}`);
    });
  }
  return starter;
};

/** Ends the minimizer and every WindowsSandbox* process that was not running before the start. */
const stopSandbox = async (starter: ChildProcess, before: ReadonlySet<string>): Promise<void> => {
  killTree(starter);
  const ours = [...(await sandboxPids())].filter((pid) => !before.has(pid));
  for (const pid of ours) {
    spawnSync(TASKKILL, ['/F', '/T', '/PID', pid], { windowsHide: true, stdio: 'ignore' });
  }
  if (ours.length > 0) {
    say(`stopped WindowsSandbox* pids ${ours.join(', ')}`);
  }
};

/** exit-code.txt's text, or null on the deadline or once Ctrl+C was pressed. */
const waitExit = async (
  out: string,
  minutes: number,
  stopped: () => boolean,
): Promise<string | null> => {
  const clock = createClock();
  const end = clock.monoMs() + minutes * 60_000;
  const file = join(out, EXIT_FILE);
  while (!stopped() && clock.monoMs() < end) {
    if (existsSync(file)) {
      return readFileSync(file, 'utf8').trim();
    }
    await clock.wait(POLL_MS);
  }
  return null;
};

const prepare = (repo: string, out: string): string => {
  rmSync(join(out, EXIT_FILE), { force: true });
  rmSync(join(out, RUNS_DIR), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const wsb = join(out, WSB_FILE);
  writeFileSync(wsb, wsbConfig({ repo, out }));
  writeFileSync(join(out, LOGON_FILE), logonScript());
  say(`wrote ${wsb}`);
  return wsb;
};

const run = async (wsb: string, out: string, minutes: number): Promise<number> => {
  const signal = { interrupted: false };
  const onSignal = (): void => {
    signal.interrupted = true;
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  const before = await sandboxPids();
  const starter = startMinimized(wsb, minutes);
  let exit: string | null = null;
  try {
    exit = await waitExit(out, minutes, () => signal.interrupted);
  } finally {
    // The guest shuts itself down after logon.cmd; on a timeout or Ctrl+C nothing else would.
    if (exit === null) {
      await stopSandbox(starter, before);
    } else {
      killTree(starter);
    }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
  if (exit === null) {
    const timedOut = `no ${EXIT_FILE} after ${String(minutes)} min`;
    say(
      `did not run: ${signal.interrupted ? 'interrupted' : timedOut}, see ${join(out, 'run.log')}`,
    );
    return 2;
  }
  const verdicts = pathVerdicts(readReports(join(out, RUNS_DIR)));
  say(`sandbox run.ts exit ${exit}, log ${join(out, 'run.log')}`);
  for (const v of verdicts) {
    say(
      `path ${String(v.path)} ${v.proven ? 'PROVEN' : 'NOT PROVEN'} - ${pathTitle(v.path)}: ${v.why}`,
    );
  }
  return verdicts.every((v) => v.proven) ? 0 : 1;
};

const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      out: { type: 'string' },
      'i-asked-the-owner': { type: 'boolean' },
      'timeout-min': { type: 'string' },
    },
  });
  const repo = resolve(values.repo ?? join(import.meta.dirname, '..', '..', '..'));
  const out = resolve(values.out ?? join(repo, '.build', 'sim-sandbox'));
  const wsb = prepare(repo, out);
  if (values['i-asked-the-owner'] !== true) {
    say(
      'did not run: the sandbox client opens a window on the desktop; pass --i-asked-the-owner once the user agreed to this run',
    );
    return 2;
  }
  if (!existsSync(SANDBOX_EXE)) {
    say(`did not run: ${SANDBOX_EXE} is missing (enable the Windows Sandbox feature, then reboot)`);
    return 2;
  }
  return run(wsb, out, Number(values['timeout-min'] ?? '15'));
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
