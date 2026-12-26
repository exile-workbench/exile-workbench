// Test double (S29): settles a promise that waits on a test store's writer, each commit landing on the next fake monotonic turn.
import type { TestStore } from '@exile-workbench/store/testing';

const MAX_TURNS = 400;

export const settleStore = async <T>(
  mono: Pick<TestStore['mono'], 'advanceAsync'>,
  pending: Promise<T>,
): Promise<T> => {
  const state = { done: false };
  const watched = pending.finally(() => {
    state.done = true;
  });
  for (let turn = 0; turn < MAX_TURNS && !state.done; turn += 1) {
    await mono.advanceAsync(0);
  }
  return watched;
};
