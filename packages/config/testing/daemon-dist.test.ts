// @layer unit. ADR-0008: a run that built no daemon never reads the bundle an earlier run left.
import { expect, it } from 'vitest';
import { builtFolder } from './daemon-dist.ts';

it("the bundle's folder is handed out only by a run that built it", () => {
  expect(builtFolder(true)).toMatch(/[\\/]\.build[\\/]test-daemon[\\/]$/u);
  expect(() => builtFolder(undefined)).toThrow('this run built no daemon bundle');
});
