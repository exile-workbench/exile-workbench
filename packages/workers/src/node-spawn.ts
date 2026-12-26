// The node spawn adapter (S10 R6, R6b, R26): Adapter of `node:child_process` onto the runner's Spawn port.
// eslint-disable-next-line no-restricted-imports -- the production spawn of the job child (S10 R6, R26)
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import type { ChildHandle, Spawn } from './child.ts';

/** The shape of `node:child_process` `spawn` the adapter calls: tests hand `spawnTracked` behind a recorder. */
export type NodeSpawnFn = (
  cmd: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

// UTF-8 decoding on the stream keeps a multi-byte character split across two chunks whole.
const toHandle = (child: ChildProcess): ChildHandle => {
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  return {
    pid: child.pid,
    onStdout: (fn) => {
      child.stdout?.on('data', fn);
    },
    onStderr: (fn) => {
      child.stderr?.on('data', fn);
    },
    // A stream error with no listener would crash the daemon: every pipe reports through the same port.
    onError: (fn) => {
      child.on('error', fn);
      child.stdout?.on('error', fn);
      child.stderr?.on('error', fn);
      child.stdin?.on('error', fn);
    },
    onClose: (fn) => {
      child.on('close', (code: number | null) => {
        fn(code);
      });
    },
    say: (text) => {
      child.stdin?.end(text);
    },
    // libuv ends the child with TerminateProcess(handle, 1) on Windows (R8).
    kill: () => {
      child.kill();
    },
  };
};

/**
 * The production Spawn (R6): the exe and the argument array as given. `detached: false` puts the child in libuv's
 * global job with kill-on-close (R6b), and no priority is set (E-S10-10).
 */
export const createNodeSpawn =
  (spawnFn: NodeSpawnFn = spawn): Spawn =>
  (req) =>
    toHandle(spawnFn(req.exe, req.args, { ...req.options, stdio: [...req.options.stdio] }));
