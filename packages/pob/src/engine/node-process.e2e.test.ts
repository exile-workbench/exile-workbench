// @layer e2e. S40 R1, R3 to R5, D-S40-4: the node start port on real processes, a tiny child of its own in place of PoB.
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { fakeClock, loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createEngines } from './engine.ts';
import { createNodeStart, type ForkFn } from './node-process.ts';

const TEST_MS = loadScaledMs(20_000);
const DEADLINE_MS = 60_000;
const POB_DIR = 'B:/Path of Building ö';
const CHILD_FILE = 'the engine child';
const ADAPTER = pathToFileURL(join(import.meta.dirname, 'node-process.ts')).href;

// It speaks the messages of `protocol.ts`; the text of a request says what it does.
const TINY_CHILD = `
const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
process.on('message', ({ id, request: { xml } }) => {
  const outputs = new Map([['Life', 1234.5], ['EHP', Infinity], ['Low', -Infinity], ['None', NaN]]);
  const value = { xml, outputs, pid: process.pid, dir: process.argv[2] };
  const answer = { id, answer: { ok: true, value } };
  const acts = {
    block: () => process.stdout.write('blocked\\n', block),
    die: () => process.stdout.write('last words ö\\n', () => {
      process.stderr.write('and a trace', () => process.exit(7));
    }),
    garbage: () => { process.send({ hello: 1 }); process.send(answer); },
    'answer, then block': () => process.send(answer, block),
  };
  (acts[xml] ?? (() => process.send(answer)))();
});
process.send({ ready: true });
`;
// The child's code instead of a file: everything else is as the adapter gives it.
const EVAL = ['--input-type=module', '--eval', TINY_CHILD] as const;

type Started = {
  readonly child: ReturnType<ForkFn>;
  readonly file: string;
  readonly args: readonly string[];
  readonly options: Parameters<ForkFn>[2];
};

const open = (exe = process.execPath) => {
  const time = fakeClock();
  const warned: unknown[] = [];
  const started: Started[] = [];
  // `fork` is `spawn` with these arguments (node lib/child_process.js): spawnTracked fails a test that leaves a child.
  const fork: ForkFn = (file, args, options) => {
    const child = spawnTracked(exe, [...EVAL, file, ...args], options);
    started.push({ child, file, args, options });
    return child;
  };
  const engines = createEngines({
    start: createNodeStart(CHILD_FILE, fork),
    clock: { monoMs: time.clock.now, setTimer: time.clock.setTimer },
    log: {
      warn: (fields) => {
        warned.push(fields['code']);
      },
    },
    dirs: { poe1: POB_DIR, poe2: POB_DIR },
  });
  const ask = async (xml: string): Promise<unknown> =>
    engines.ask(
      'poe2',
      { op: 'measure', xml, changes: [] },
      { signal: new AbortController().signal, deadlineMs: DEADLINE_MS },
    );
  /** What the tiny child answers, made by the n-th process. */
  const tiny = (n: number, xml: string): unknown => ({
    ok: true,
    value: {
      xml,
      outputs: new Map([
        ['Life', 1234.5],
        ['EHP', Infinity],
        ['Low', -Infinity],
        ['None', NaN],
      ]),
      pid: started[n - 1]?.child.pid,
      dir: POB_DIR,
    },
  });
  return { engines, ask, tiny, warned, started, advance: time.advance };
};

const isRunning = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
      return false;
    }
    throw error;
  }
};

// A daemon of its own that forks the child for real, makes it block and says its pid.
const DAEMON = `
import { fork } from 'node:child_process';
import { createNodeStart } from ${JSON.stringify(ADAPTER)};
const none = () => undefined;
const start = createNodeStart(process.execPath, (file, args, options) =>
  fork(file, args, { ...options, execArgv: ${JSON.stringify(EVAL)} }));
const engine = start('dir', { onPrinted: none, onError: none, onExit: none, onMessage: (message) => {
  if (message.ready) {
    engine.send({ id: 1, request: { op: 'measure', xml: 'answer, then block', changes: [] } });
  } else {
    console.log(message.answer.value.pid);
  }
} });
`;

describe('the node start port', () => {
  it(
    'starts a windowless node with the PoB folder and carries a Map, infinity and not-a-number as themselves',
    async () => {
      const t = open();

      expect(await t.ask('Відьма ö')).toEqual(t.tiny(1, 'Відьма ö'));
      expect(await t.ask('garbage')).toEqual(t.tiny(1, 'garbage'));
      expect(t.warned).toEqual(['pob.engine-error']);
      expect(t.started.map(({ file, args, options }) => ({ file, args, options }))).toEqual([
        {
          file: CHILD_FILE,
          args: [POB_DIR],
          options: {
            windowsHide: true,
            detached: false,
            serialization: 'advanced',
            execArgv: [],
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
          },
        },
      ]);

      await t.engines.stop();
      expect(t.started[0]?.child.signalCode).toBe('SIGTERM');
    },
    TEST_MS,
  );

  it(
    'hands over the last lines of a process that died, the unfinished one too',
    async () => {
      const t = open();

      // Two pipes: which of them is read first is not fixed.
      const printed: unknown = expect.arrayContaining(['and a trace', 'last words ö']);
      expect(await t.ask('die')).toMatchObject({ ok: false, code: 'engine-died', printed });
      expect(t.engines.state().lastDeath?.reason).toContain('exit code 7');
      expect(await t.ask('next')).toEqual(t.tiny(3, 'next'));
      await t.engines.stop();
    },
    TEST_MS,
  );

  it(
    'ends a process that is blocked in a call, and the next request gets a new one',
    async () => {
      const t = open();
      const late = t.ask('block');
      const next = t.ask('next');
      const stdout = t.started[0]?.child.stdout;
      if (stdout === null || stdout === undefined) {
        throw new Error('the child has no output pipe');
      }
      await once(stdout, 'data');
      await t.advance(DEADLINE_MS);

      expect(await late).toMatchObject({ code: 'engine-timeout', printed: ['blocked'] });
      expect(await next).toEqual(t.tiny(2, 'next'));
      expect(t.started[0]?.child.signalCode).toBe('SIGTERM');
      await t.engines.stop();
    },
    TEST_MS,
  );

  it(
    'a node that is not there is a death, not a crash of the daemon',
    async () => {
      const t = open(join(import.meta.dirname, 'no-node.exe'));

      expect(await t.ask('a')).toMatchObject({ ok: false, code: 'engine-died' });
      expect(t.engines.state().alive.poe2).toBe(0);
    },
    TEST_MS,
  );

  // A blocked child hears no closed channel, so only the job of the process that forked it can end it.
  it(
    'a forked child that is blocked ends with the daemon, killed from outside',
    async () => {
      const daemon = spawnTracked(process.execPath, ['--input-type=module', '--eval', DAEMON], {
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      if (daemon.stdout === null) {
        throw new Error('the daemon has no output pipe');
      }
      const said: readonly unknown[] = await once(
        createInterface({ input: daemon.stdout }),
        'line',
      );
      const pid = Number(said[0]);
      expect(isRunning(pid)).toBe(true);
      try {
        const exited = once(daemon, 'exit');
        daemon.kill();
        await exited;
        await expect.poll(() => isRunning(pid), { timeout: 5000 }).toBe(false);
      } finally {
        if (isRunning(pid)) {
          process.kill(pid);
        }
      }
    },
    TEST_MS,
  );
});
