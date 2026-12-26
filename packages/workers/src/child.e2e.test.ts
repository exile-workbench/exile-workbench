// @layer e2e. The node spawn adapter on real scripted children (S10 R6, R6b, R7, R8, R9, AC5, AC6, AC8, AC9): the spawn options, progress lines, the timeout kill and the exit codes.
// eslint-disable-next-line no-restricted-imports -- AC5 reads the workers sources for a setPriority call (S10 R6)
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, spawnTracked, testRunId } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createLineReader, type LineFields } from './child-lines.ts';
import { runChild } from './child.ts';
import type { Cancel, MonotonicClock } from './job.ts';
import { createNodeSpawn, type NodeSpawnFn } from './node-spawn.ts';
import { buildRunDraft } from './run-record.ts';

const SCRIPT = fileURLToPath(new URL('../testing/scripted-child.ts', import.meta.url));
const SRC = fileURLToPath(new URL('.', import.meta.url));
const JOB = 'backup';
const TEST_TIMEOUT_MS = loadScaledMs(20_000);
const RUN_TIMEOUT_MS = 15_000;

// A real clock: the child is a real process, so its waits run on real time (AC8's 1,000 ms timeout).
const realClock: MonotonicClock = {
  // eslint-disable-next-line no-restricted-properties -- the e2e runner's monotonic clock around a real child (S10 AC8)
  now: () => performance.now(),
  setTimer: (ms, fn): Cancel => {
    // eslint-disable-next-line no-restricted-globals -- the e2e runner's real timer around a real child (S10 AC8)
    const timer = setTimeout(fn, ms);
    return () => {
      clearTimeout(timer);
    };
  },
} as const;

type Entry = { readonly level: 'info' | 'warn' | 'error'; readonly fields: LineFields };
type Recorded = { readonly cmd: string; readonly args: readonly string[]; readonly opts: unknown };

// spawnTracked behind a recorder: a leaked child fails its test, and AC5 reads the options as passed.
// `breakStreams` destroys the child's stdout and stderr with an error once the adapter has wrapped them.
const recordingSpawn = (
  o: { readonly breakStreams?: true } = {},
): {
  readonly fn: NodeSpawnFn;
  readonly calls: readonly Recorded[];
} => {
  const calls: Recorded[] = [];
  return {
    fn: (cmd, args, opts) => {
      calls.push({ cmd, args: [...args], opts });
      const child = spawnTracked(cmd, args, opts);
      if (o.breakStreams === true) {
        queueMicrotask(() => {
          child.stdout?.destroy(new Error('stdout probe'));
          child.stderr?.destroy(new Error('stderr probe'));
        });
      }
      return child;
    },
    calls,
  };
};

const run = async (o: {
  readonly exe: string;
  readonly args: readonly string[];
  readonly timeoutMs?: number;
  readonly breakStreams?: true;
}) => {
  const entries: Entry[] = [];
  const push =
    (level: Entry['level']) =>
    (fields: LineFields): void => {
      entries.push({ level, fields });
    };
  const log = { info: push('info'), warn: push('warn'), error: push('error') } as const;
  const recorder = recordingSpawn(o.breakStreams === true ? { breakStreams: true } : {});
  const child = runChild({
    spawn: createNodeSpawn(recorder.fn),
    command: { exe: o.exe, args: () => o.args, timeoutMs: o.timeoutMs ?? RUN_TIMEOUT_MS },
    exe: o.exe,
    job: JOB,
    clock: realClock,
    presence: () => 'closed',
    policy: 'ignore',
    lines: createLineReader({ job: JOB, log }),
    log,
  });
  const result = await child.done;
  await child.closed;
  const draft = buildRunDraft({
    job: JOB,
    game: 'poe2',
    trigger: 'run-now',
    pid: result.pid,
    startedAt: 0,
    endedAt: 0,
    ending: result.ending,
    progress: result.progress,
    logTail: result.tail,
  });
  return { result, draft, entries, calls: recorder.calls };
};

const protocolWarns = (entries: readonly Entry[]): readonly Entry[] =>
  entries.filter((e) => e.level === 'warn' && e.fields['code'] === 'job.protocol');

const sources = async (): Promise<readonly string[]> => {
  const names = await readdir(SRC, { recursive: true });
  return names.filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts')).map((n) => join(SRC, n));
};

describe('child e2e', () => {
  it(
    'a child asked for with a piped stdin hears the one line said to it and ends by itself (S39 R24)',
    async () => {
      const heard: string[] = [];
      const log = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
      const script =
        "process.stdout.write('ready'); process.stdin.on('data', (d) => process.stdout.write('heard ' + d));";
      const child = runChild({
        spawn: createNodeSpawn(recordingSpawn().fn),
        command: { exe: process.execPath, args: () => ['-e', script], timeoutMs: RUN_TIMEOUT_MS },
        exe: process.execPath,
        job: JOB,
        clock: realClock,
        presence: () => 'closed',
        policy: 'ignore',
        lines: {
          ...createLineReader({ job: JOB, log }),
          stdout: (chunk) => {
            heard.push(chunk);
            if (chunk === 'ready') {
              child.say('keep\n');
            }
          },
        },
        log,
        stdin: 'pipe',
      });

      expect((await child.done).ending).toEqual({ kind: 'exited', code: 0 });
      expect(heard.join('')).toBe('readyheard keep\n');
      // Said to an ended child: nothing happens.
      child.say('drop\n');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a spawn through createNodeSpawn records windowsHide true, detached false, no shell, the exe and the arguments as given with nothing before them, and a source scan of packages/workers/src finds no setPriority call',
    async () => {
      const args = [SCRIPT, 'exit', '0'];
      const { calls, draft } = await run({ exe: process.execPath, args });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.cmd).toBe(process.execPath);
      expect(calls[0]?.args).toEqual(args);
      expect(calls[0]?.opts).toEqual({
        windowsHide: true,
        detached: false,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      expect(draft.outcome).toBe('changed');
      const files = await sources();
      expect(files.some((f) => f.endsWith('node-spawn.ts'))).toBe(true);
      for (const file of files) {
        expect(await readFile(file, 'utf8'), file).not.toContain('setPriority');
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a scripted child printing progress 0/3, hello, progress 2/3, progress 9/3 ends with progress 2/3 and one job.protocol warn',
    async () => {
      const { result, entries } = await run({
        exe: process.execPath,
        args: [SCRIPT, 'progress', 'progress 0/3', 'hello', 'progress 2/3', 'progress 9/3'],
      });
      expect(result.ending).toEqual({ kind: 'exited', code: 0 });
      expect(result.progress).toEqual({ n: 2, m: 3 });
      expect(protocolWarns(entries)).toHaveLength(1);
      expect(protocolWarns(entries)[0]?.fields['line']).toBe('hello');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a multi-byte character split across two stdout chunks decodes as one character',
    async () => {
      // `hello ö` with the two bytes of `ö` (c3 b6) in two writes, a pause between them.
      const { entries } = await run({
        exe: process.execPath,
        args: [SCRIPT, 'bytes', '68656c6c6f20c3', 'b60a'],
      });
      expect(protocolWarns(entries).map((e) => e.fields['line'])).toEqual(['hello ö']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an error on the child stdout and stderr streams is logged as job.child-error and the run still ends on its exit',
    async () => {
      const { result, entries } = await run({
        exe: process.execPath,
        args: [SCRIPT, 'sleep', '300'],
        breakStreams: true,
      });
      expect(result.ending).toEqual({ kind: 'exited', code: 0 });
      const errors = entries
        .filter((e) => e.fields['code'] === 'job.child-error')
        .map((e) => e.fields['error']);
      expect(errors).toEqual(['stdout probe', 'stderr probe']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a scripted child sleeping past a 1000 ms timeout is killed and ends killed by timeout with exit code null and outcome failed',
    async () => {
      const { result, draft } = await run({
        exe: process.execPath,
        args: [SCRIPT, 'sleep', '60000'],
        timeoutMs: 1000,
      });
      expect(result.ending).toEqual({ kind: 'killed', by: 'timeout' });
      expect(result.pid).toEqual(expect.any(Number));
      expect(draft.stoppedBy).toBe('timeout');
      expect(draft.exitCode).toBeNull();
      expect(draft.outcome).toBe('failed');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'scripted children exiting 0, 1, 2 and 3 end changed, failed, failed, failed with their codes and an absolute exe path that does not exist ends spawn-failed with pid null',
    async () => {
      const outcomes: unknown[] = [];
      for (const code of [0, 1, 2, 3]) {
        const { draft } = await run({
          exe: process.execPath,
          args: [SCRIPT, 'exit', String(code)],
        });
        outcomes.push({ outcome: draft.outcome, exitCode: draft.exitCode });
      }
      expect(outcomes).toEqual([
        { outcome: 'changed', exitCode: 0 },
        { outcome: 'failed', exitCode: 1 },
        { outcome: 'failed', exitCode: 2 },
        { outcome: 'failed', exitCode: 3 },
      ]);
      const missing = join(tmpdir(), `ew-missing-${testRunId()}`, 'ew-backup.exe');
      const { result, draft } = await run({ exe: missing, args: [] });
      expect(result.ending.kind).toBe('spawn-failed');
      expect(draft.pid).toBeNull();
      expect(draft.outcome).toBe('failed');
      expect(draft.error).toEqual(expect.any(String));
    },
    TEST_TIMEOUT_MS,
  );
});
