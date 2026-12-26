// The grading child's entry: binds the real ports, runs the five steps and sets the exit code; the jobs module's job runner starts it.
import { setPriority } from 'node:os';
import { createClock, nextMacrotask } from '../../../adapters/clock.ts';
import { runGrading, type ExitCode } from './run.ts';

const main = async (): Promise<ExitCode> => {
  const clock = createClock();
  return runGrading({
    argv: process.argv.slice(2),
    now: clock.nowMs,
    clocks: {
      nowMs: clock.nowMs,
      monoMs: clock.monoMs,
      yieldMacrotask: nextMacrotask,
      setTimeout: (fn, ms) => clock.setTimer(ms, fn),
    },
    yieldMacrotask: nextMacrotask,
    runId: clock.runId,
    stdout: (line) => {
      process.stdout.write(`${line}\n`);
    },
    stderr: (line) => {
      process.stderr.write(`${line}\n`);
    },
    setPriority: (priority) => {
      setPriority(priority);
    },
  });
};

// The exit code with a normal return, never process.exit: pending stderr lines still flush.
process.exitCode = await main();
