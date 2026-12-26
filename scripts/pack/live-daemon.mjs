// The pack's guard against a live daemon (S38 R19): the ship build rewrites apps/daemon/dist, so a node process running from this checkout's dist stops the pack before anything is built; a listing that fails or does not show the pack itself could not check. Exports refuseLiveDaemon.
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { DidNotRun } from './smoke-vision.mjs';

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const WITHIN_MS = 30_000;
// One row per node.exe: pid, a tab, its command line. No double quotes: node's argument quoting would escape them.
const LIST =
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object Name -eq node.exe | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }';

/** @typedef {{ readonly stdout: string, readonly status: number | null }} Ran */

/** @returns {Ran} */
const listNode = () =>
  spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', LIST], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: WITHIN_MS,
  });

/** @param {string} path */
const spelled = (path) => path.replaceAll('/', '\\').toLowerCase();

/**
 * Throws DidNotRun when a node process runs from `<root>\apps\daemon\dist\`, or when the listing failed, timed out
 * (status null) or does not name the pack's own process. Returns how many node processes it read.
 * @param {string} root The checkout. @param {() => Ran} [list] @param {number} [self] The pack's own pid.
 */
export const refuseLiveDaemon = (root, list = listNode, self = process.pid) => {
  const { stdout, status } = list();
  const rows = stdout
    .split(/\r?\n/u)
    .filter((line) => line.includes('\t'))
    .map((line) => ({
      pid: line.slice(0, line.indexOf('\t')),
      command: line.slice(line.indexOf('\t') + 1),
    }));
  const unchecked = (/** @type {string} */ why) =>
    new DidNotRun(`could not check for a daemon running from apps\\daemon\\dist: ${why}`);
  if (status !== 0) {
    throw unchecked(`the listing exited ${String(status)}`);
  }
  if (!rows.some(({ pid }) => pid === String(self))) {
    throw unchecked('the listing does not show the pack itself');
  }
  const dist = spelled(`${root}\\apps\\daemon\\dist\\`);
  const live = rows.find(({ command }) => spelled(command).includes(dist));
  if (live !== undefined) {
    throw new DidNotRun(
      `process ${live.pid} runs this checkout's apps\\daemon\\dist: the build would rewrite the files it uses. Fix: pack in a separate worktree`,
    );
  }
  return rows.length;
};
