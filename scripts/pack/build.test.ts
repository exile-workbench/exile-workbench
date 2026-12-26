// @layer module. S38 R1: a step of the ship build that ends with another code stops the build and is named. The seam: a program's exit code.
import { cwd, execPath } from 'node:process';
import { expect, it } from 'vitest';
import { runStep } from './build.mjs';

it('a step that fails is thrown by its name and its code', () => {
  expect(() => {
    runStep('build the daemon', execPath, { args: ['--no-such-flag'], cwd: cwd() });
  }).toThrow('build the daemon failed: exit 9');
});
