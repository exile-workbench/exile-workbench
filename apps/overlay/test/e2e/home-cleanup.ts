// The e2e's Electron home cleanup: ends a still-running Electron child's process tree, then every process of that
// Electron binary still naming the home, then removes the home. Nothing here throws into a test: a home that cannot
// be removed, or a process list that cannot be read, is logged, and the home is listed for the next run's sweep. The
// sweep removes listed homes and ew-overlay-e2e-* folders older than an hour, only directly under the temp folder,
// never through a junction or link. Exports endElectron, releaseHome, removeHome, sweepHomes and their pure parts.
import type { ChildProcess } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Result } from '@exile-workbench/contracts';
import { endTracked, PROGRAM_MS, spawnTracked, type Ending } from '@exile-workbench/config/testing';
import { createClock } from '../../src/adapters/clock.ts';

export const HOME_PREFIX = 'ew-overlay-e2e-';
export const LEFTOVERS = 'ew-overlay-e2e-leftovers.txt';
const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';
// Windows PowerShell by absolute path: always present, never a PATH lookup.
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const { gone: RELEASE_MS, close: KILL_MS, query: QUERY_MS } = PROGRAM_MS;
const POLL_MS = 250;
const REMOVE = { recursive: true, force: true, maxRetries: 40, retryDelay: 250 } as const;
const STALE_MS = 3_600_000;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const failed = <T>(e: unknown): Result<T, string> => ({ ok: false, error: messageOf(e) });

type Ran = { readonly code: number | null; readonly out: string };

/** Runs a windowless tool to its end or its timeout (the child is then killed); a start failure is a refusal. */
const run = async (
  file: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<Result<Ran, string>> =>
  new Promise((done) => {
    // spawnTracked starts every child windowless; `timeout` kills it when the deadline passes.
    const child = spawnTracked(file, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      // A test beside this one may end while the tool runs: its child check must not end it.
      life: 'driver',
      timeout: timeoutMs,
    });
    let out = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      out += chunk;
    });
    child.once('error', (e) => {
      done(failed(e));
    });
    child.once('close', (code, signal) => {
      done(
        signal === null
          ? { ok: true, value: { code, out } }
          : { ok: false, error: `${file} ended by ${signal} (timeout ${String(timeoutMs)} ms)` },
      );
    });
  });

/**
 * Ends a still-running Electron child and every process it started (/T), and waits until it is gone; an exited child is
 * left alone. Under load a killed Electron stays 1 to 15 s, and Windows lists it with no path by then, so a query of the
 * processes cannot tell (measured 13.12.2026).
 */
export const endElectron = async (child: Ending): Promise<void> => {
  try {
    // Longer than another child gets: its home is removed after it.
    if (!(await endTracked(child, RELEASE_MS))) {
      process.stderr.write(
        `e2e: Electron ${String(child.pid)} is killed and not gone after ${String(RELEASE_MS)} ms\n`,
      );
    }
  } catch (e) {
    process.stderr.write(`e2e: ${messageOf(e)}\n`);
  }
};

/** The pids in a query's output, one per line; blank and non-numeric lines, 0 and `self` are dropped. */
export const parsePids = (out: string, self: number): readonly number[] =>
  out
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => /^\d+$/u.test(line))
    .map(Number)
    .filter((pid) => pid > 0 && pid !== self);

// The binary through pnpm's links and as the OS may report it (its real path); -contains compares without case.
const realpathOr = (path: string): string => (existsSync(path) ? realpathSync(path) : path);

const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The pids of the Electron binary's processes whose command line names the home, or a refusal: could not check. */
export const holderPids = async (
  home: string,
  electronExe: string,
): Promise<Result<readonly number[], string>> => {
  // The home rides in an encoded command, so this query's own command line does not name it.
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and (@(${quoted(electronExe)}, ${quoted(realpathOr(electronExe))}) -contains $_.ExecutablePath) -and $_.CommandLine -and $_.CommandLine.Contains(${quoted(home)}) } | ForEach-Object { $_.ProcessId }`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const ran = await run(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    QUERY_MS,
  );
  if (!ran.ok) {
    return ran;
  }
  return ran.value.code === 0
    ? { ok: true, value: parsePids(ran.value.out, process.pid) }
    : { ok: false, error: `the process query exited ${String(ran.value.code)}` };
};

/**
 * Ends Electron's tree while the child runs, then each Electron process still naming the home (by pid alone, no /T),
 * until none is left or 20 s passed. Returns the pids left, or a refusal when the process list could not be read.
 */
export const releaseHome = async (
  home: string,
  child: ChildProcess,
  electronExe: string,
): Promise<Result<readonly number[], string>> => {
  const clock = createClock();
  await endElectron(child);
  const end = clock.monoMs() + RELEASE_MS;
  let holders = await holderPids(home, electronExe);
  while (holders.ok && holders.value.length > 0 && clock.monoMs() < end) {
    for (const pid of holders.value) {
      await run(TASKKILL, ['/F', '/PID', String(pid)], KILL_MS);
    }
    await clock.wait(POLL_MS);
    holders = await holderPids(home, electronExe);
  }
  return holders;
};

/** Releases and removes the home; every failure is logged, none is thrown. */
export const cleanHome = async (
  home: string,
  child: ChildProcess,
  electronExe: string,
): Promise<void> => {
  const held = await releaseHome(home, child, electronExe);
  if (!held.ok) {
    process.stderr.write(`e2e: could not check what holds ${home}: ${held.error}\n`);
  } else if (held.value.length > 0) {
    process.stderr.write(`e2e: pids ${held.value.join(', ')} still hold ${home}\n`);
  }
  removeHome(home);
};

/** Deletes a folder tree; throws when it cannot. */
type Remove = (path: string) => void;

const removeWithRetries: Remove = (path) => {
  rmSync(path, REMOVE);
};

const removeOnce: Remove = (path) => {
  rmSync(path, { recursive: true, force: true });
};

const tryRemove = (path: string, remove: Remove): Result<true, string> => {
  try {
    remove(path);
    return { ok: true, value: true };
  } catch (e) {
    return failed(e);
  }
};

const tryAppend = (file: string, line: string): Result<true, string> => {
  try {
    appendFileSync(file, `${line}\n`);
    return { ok: true, value: true };
  } catch (e) {
    return failed(e);
  }
};

/**
 * Removes the home. A home that still cannot be removed is reported on stderr and listed for the next run's sweep;
 * a list that cannot be written is reported too. Never throws: the test's own result stands.
 */
export const removeHome = (
  home: string,
  opts: { readonly tmp?: string; readonly remove?: Remove } = {},
): boolean => {
  const removed = tryRemove(home, opts.remove ?? removeWithRetries);
  if (!removed.ok) {
    const listed = tryAppend(join(opts.tmp ?? tmpdir(), LEFTOVERS), home);
    const where = listed.ok ? 'listed for the next run' : 'not listed either: ' + listed.error;
    process.stderr.write(`e2e: ${home} not removed (${removed.error}), ${where}\n`);
  }
  return removed.ok;
};

/**
 * A folder the sweep may delete: directly under `tmp`, named with the prefix, a real directory (lstat: a junction or
 * link is never followed or removed). `nowMs` given = also older than an hour.
 */
export const isSweepable = (path: string, tmp: string, nowMs?: number): boolean => {
  const full = resolve(path);
  const name = basename(full);
  if (dirname(full).toLowerCase() !== resolve(tmp).toLowerCase()) {
    return false;
  }
  if (!name.startsWith(HOME_PREFIX) || name === LEFTOVERS) {
    return false;
  }
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (stat === undefined || stat.isSymbolicLink() || !stat.isDirectory()) {
    return false;
  }
  return nowMs === undefined || nowMs - stat.mtimeMs > STALE_MS;
};

const sweepIn = (tmp: string, nowMs: number): number => {
  const leftovers = join(tmp, LEFTOVERS);
  const listed = existsSync(leftovers)
    ? readFileSync(leftovers, 'utf8')
        .split(/\r?\n/u)
        .filter((line) => line !== '' && isSweepable(line, tmp))
    : [];
  const stale = readdirSync(tmp)
    .map((name) => join(tmp, name))
    .filter((path) => isSweepable(path, tmp, nowMs));
  const targets = [...new Set([...listed, ...stale])];
  // A folder still held (a run in another worktree, a process not yet gone) stays listed for the next sweep.
  const kept = targets.filter((path) => !tryRemove(path, removeOnce).ok);
  writeFileSync(leftovers, kept.map((path) => `${path}\n`).join(''));
  return targets.length - kept.length;
};

/** The sweep at an e2e file's start; returns how many folders it removed, or a refusal it never throws. */
export const sweepHomes = (tmp: string = tmpdir()): Result<number, string> => {
  try {
    return { ok: true, value: sweepIn(tmp, createClock().nowMs()) };
  } catch (e) {
    return failed(e);
  }
};
