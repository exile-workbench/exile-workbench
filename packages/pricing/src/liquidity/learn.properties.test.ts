// @layer unit. The old in-place flip of `accepted` and the appended rebase copies fold any sample
// stream to equal accepted histories and rows, on the fixed seed fast-check prints on failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROPERTY_SEED } from '../testing/arbitraries.ts';
import { learnRung, type LearnInput, type LearnStep } from './learn.ts';

/** The learn op of the store reads the key's newest 200 accepted ratios. */
const HISTORY_WINDOW = 200;

type Sample = { ratio: number; accepted: boolean };
type Row = { ewma: number; samples: number } | null;

const window = (samples: readonly Sample[]): number[] =>
  samples
    .filter((s) => s.accepted)
    .slice(-HISTORY_WINDOW)
    .map((s) => s.ratio);

/** The unbroken run of rejected samples at the end, oldest first, at most 2 (the third re-bases). */
const trailingOf = (samples: readonly Sample[]): number[] => {
  const run: number[] = [];
  for (let i = samples.length - 1; i >= 0 && run.length < 2; i -= 1) {
    const sample = samples[i];
    if (sample === undefined || sample.accepted) {
      break;
    }
    run.unshift(sample.ratio);
  }
  return run;
};

/** The old store: one list, a re-base flips the run's `accepted` to 1 in place. */
const oldFold = (samples: Sample[], step: LearnStep): void => {
  if (step.kind === 'skip') {
    return;
  }
  samples.push({ ratio: step.ratio, accepted: step.kind === 'accept' });
  if (step.kind === 'rebase') {
    for (let i = samples.length - step.run; i < samples.length; i += 1) {
      const sample = samples[i];
      if (sample !== undefined) {
        sample.accepted = true;
      }
    }
  }
};

/** As the store does: the rejected rows stay at 0 and one accepted copy per run sample is appended. */
const newFold = (samples: Sample[], step: LearnStep): void => {
  if (step.kind === 'skip') {
    return;
  }
  samples.push({ ratio: step.ratio, accepted: step.kind === 'accept' });
  if (step.kind === 'rebase') {
    const run = samples.slice(-step.run).map((s) => s.ratio);
    samples.push(...run.map((ratio) => ({ ratio, accepted: true })));
  }
};

const rowOf = (row: Row, step: LearnStep): Row =>
  step.kind === 'accept' || step.kind === 'rebase' ? step.row : row;

const sorted = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

describe('learner', () => {
  it("over any sample stream the old in-place flip of accepted and R8's rebase copies leave equal accepted-history multisets and equal rows after every sample", () => {
    const totals = fc.tuple(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 400 }));
    fc.assert(
      fc.property(fc.array(totals, { minLength: 1, maxLength: 260 }), (stream) => {
        const oldSamples: Sample[] = [];
        const newSamples: Sample[] = [];
        let oldRow: Row = null;
        let newRow: Row = null;
        for (const [totalBefore, totalAfter] of stream) {
          const rung = { droppedId: 'explicit.stat_1', totalBefore, totalAfter };
          const oldInput: LearnInput = {
            history: window(oldSamples),
            trailing: trailingOf(oldSamples),
            row: oldRow,
          };
          const newInput: LearnInput = {
            history: window(newSamples),
            trailing: trailingOf(newSamples),
            row: newRow,
          };
          const oldStep = learnRung(oldInput, rung);
          const newStep = learnRung(newInput, rung);
          oldFold(oldSamples, oldStep);
          newFold(newSamples, newStep);
          oldRow = rowOf(oldRow, oldStep);
          newRow = rowOf(newRow, newStep);
          expect(sorted(window(newSamples))).toEqual(sorted(window(oldSamples)));
          expect(newRow).toEqual(oldRow);
        }
      }),
      { seed: PROPERTY_SEED, numRuns: 200 },
    );
  });
});
