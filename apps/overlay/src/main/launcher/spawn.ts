// The daemon spawner (S6 R25, X43), an Adapter over child_process: the pinned node.exe runs the bundle windowless and detached, stdin and stdout ignored, the first 4096 characters of stderr kept.
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { messageOf } from '../error-text.ts';

const STDERR_KEPT = 4096;

/** A process that runs a daemon.mjs, by its command line. */
export type DaemonProcess = { readonly pid: number; readonly command: string };

/** What runs: `<nodeExe> <bundle> --data-dir <dataDir>`. */
type DaemonCommand = {
  readonly nodeExe: string;
  readonly bundle: string;
  readonly dataDir: string;
};

/** How the child ended: its exit code (null when killed or never started), the kept stderr, the spawn error if any. */
export type DaemonExit = {
  readonly code: number | null;
  readonly stderr: string;
  readonly error: string | null;
};

type SpawnedDaemon = {
  /** Undefined when the process never started. */
  readonly pid: number | undefined;
  /** Settles when the child exits or fails to start. */
  readonly exited: Promise<DaemonExit>;
  /** Lets the overlay quit without waiting on a daemon that outlives it. */
  readonly release: () => void;
  /** S6 R25: ends a child the overlay's quit could not stop by POST /shutdown (it was not listening yet). */
  readonly kill: () => void;
};

export type Spawner = (command: DaemonCommand) => SpawnedDaemon;

/** child_process.spawn's argument-array form, the seam a test wraps to see the options. */
export type SpawnFn = (
  file: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

/** Whether the process `pid` runs: signal 0 only asks. A refusal (EPERM) is a process that exists. */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
};

/** @public */ export const POWERSHELL =
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const LIST_TIMEOUT_MS = 10_000;
// One row per process: its number, a tab, its command line. No double quotes: node's argument quoting would escape them.
const LIST =
  "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*daemon.mjs*' -and $_.ProcessId -ne $PID } | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }";

/** The processes whose command line names a daemon.mjs, null when the process list could not be read. */
const listDaemons = async (signal: AbortSignal): Promise<readonly DaemonProcess[] | null> =>
  new Promise((done) => {
    execFile(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-Command', LIST],
      { windowsHide: true, signal, encoding: 'utf8' },
      (error, stdout) => {
        const rows = stdout.split(/\r?\n/u).filter((line) => line.includes('\t'));
        done(
          error === null
            ? rows.map((row) => ({
                pid: Number(row.slice(0, row.indexOf('\t'))),
                command: row.slice(row.indexOf('\t') + 1),
              }))
            : null,
        );
      },
    );
  });

/** Ends a process at once; its own children end with it (S10 R6b's job). Null, or why it was not ended. */
const killProcess = (pid: number): string | null => {
  try {
    process.kill(pid);
    return null;
  } catch (error) {
    return messageOf(error);
  }
};

/** What the launcher asks of processes it did not spawn: the real side of LaunchPorts' three. */
export const processPorts = {
  alive: isAlive,
  daemons: async (signal: AbortSignal = AbortSignal.timeout(LIST_TIMEOUT_MS)) =>
    listDaemons(signal),
  kill: killProcess,
} as const;

type Unrefable = { readonly unref: () => void };

// A piped stdio stream is a net.Socket, whose unref lets the overlay exit while the daemon still runs.
const canUnref = (value: unknown): value is Unrefable =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'unref') === 'function';

/** The real spawner over `spawnFn`. */
export const createSpawner =
  (spawnFn: SpawnFn = spawn): Spawner =>
  (command) => {
    const child = spawnFn(command.nodeExe, [command.bundle, '--data-dir', command.dataDir], {
      windowsHide: true,
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < STDERR_KEPT) {
        stderr = `${stderr}${chunk}`.slice(0, STDERR_KEPT);
      }
    });
    child.stderr?.on('error', () => undefined);
    const exited = new Promise<DaemonExit>((resolve) => {
      child.once('error', (e) => {
        resolve({ code: null, stderr, error: e.message });
      });
      child.once('close', (code) => {
        resolve({ code, stderr, error: null });
      });
    });
    return {
      pid: child.pid,
      exited,
      release: () => {
        child.unref();
        if (canUnref(child.stderr)) {
          child.stderr.unref();
        }
      },
      kill: () => {
        child.kill();
      },
    };
  };
