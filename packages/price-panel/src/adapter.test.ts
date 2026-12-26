// @layer unit. S21 R17, R19: a game adapter's relayed progress payload parses into the door's ProgressEvent, or is
// dropped: the IPC hop is a boundary even though main parsed the frame.
import type { PriceProgress } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { progressEventOf } from './adapter.ts';

const progress = (): PriceProgress => ({
  ask: '0123456789abcdef',
  phase: 'searching',
  search: { n: 1, of: 5 },
  wait: null,
  provisional: null,
});

describe('progressEventOf', () => {
  it('a frame of seq 3 and a progress is that event', () => {
    expect(progressEventOf({ seq: 3, progress: progress() })).toEqual({
      seq: 3,
      progress: progress(),
    });
  });

  it('a frame with a negative seq is dropped', () => {
    expect(progressEventOf({ seq: -1, progress: progress() })).toBeNull();
  });

  it('a frame with a key beyond seq and progress is dropped', () => {
    expect(progressEventOf({ seq: 3, progress: progress(), extra: 1 })).toBeNull();
  });

  it('a payload that is no object is dropped', () => {
    expect(progressEventOf('seq 3')).toBeNull();
  });
});
