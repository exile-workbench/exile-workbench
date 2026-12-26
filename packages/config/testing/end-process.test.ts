// @layer module. When a killed child counts as ended: Windows' word on the kill is enough, and a kill it refused stays an error while the process runs.
import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { endProcess } from './end-process.ts';

const end = async (seen: {
  readonly exit: 'onKill' | 'never';
  readonly code: number | null;
  readonly isAlive?: boolean;
  readonly killed?: boolean;
}) => {
  const child = Object.assign(new EventEmitter(), {
    pid: 7,
    exitCode: null,
    signalCode: null,
    killed: seen.killed ?? false,
  });
  return endProcess(child, {
    waitMs: 5,
    isAlive: () => seen.isAlive ?? true,
    kill: async () => {
      if (seen.exit === 'onKill') {
        child.emit('exit', 1);
      }
      return Promise.resolve({ code: seen.code, said: `exit ${String(seen.code)}` });
    },
  });
};

it.each([
  { what: 'its exit came', seen: { exit: 'onKill', code: 0 }, hasExited: true },
  {
    what: 'its exit came although taskkill failed',
    seen: { exit: 'onKill', code: 1 },
    hasExited: true,
  },
  {
    what: 'taskkill confirmed the kill and no exit came',
    seen: { exit: 'never', code: 0 },
    hasExited: false,
  },
  {
    what: 'it was gone before the kill',
    seen: { exit: 'never', code: 128, isAlive: false },
    hasExited: false,
  },
  {
    what: 'its driver had killed it before',
    seen: { exit: 'never', code: 1, killed: true },
    hasExited: false,
  },
] as const)('a child has ended when $what', async ({ seen, hasExited }) => {
  expect(await end(seen)).toBe(hasExited);
});

it.each([1, 128, null])(
  'a child that runs on after a kill that ended with %s is an error',
  async (code) => {
    await expect(end({ exit: 'never', code })).rejects.toThrow(
      `child pid 7 is still running 5 ms after the kill (exit ${String(code)})`,
    );
  },
);
