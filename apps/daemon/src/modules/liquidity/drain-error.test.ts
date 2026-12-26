// @layer unit. S30 R1, D-S30P-4: the drain's last error, a code and never the failure's own text (it may hold a path). A failed progress read, a failed or unparsed heavy read and a thrown loop set it, a drain that ends clean clears it, and the status keeps its three members.
import { describe, expect, it } from 'vitest';
import type { Result } from '@exile-workbench/contracts';
import type { LiquidityStore, Reads } from '@exile-workbench/store';
import { createDrain, type Drain } from './drain.ts';
import { STORE_LEARNER } from './parse-run.ts';

type Progress = ReturnType<LiquidityStore['progress']>;
type Read = Awaited<ReturnType<Reads['run']>>;

const GOOD_PROGRESS: Progress = {
  ok: true,
  value: { gen: 1, lastCheckId: 0, unreadable: 0 },
} as const;
const EMPTY_READ: Read = { ok: true, value: [] } as const;

const refused = (
  detail: string,
): Result<never, { readonly code: 'store.read'; detail: string }> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

/** Lets every pending microtask of the drain run: nothing here waits on a timer. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 100; i += 1) {
    await Promise.resolve();
  }
};

/** One drain whose reads answer from `answers`, changed between triggers. */
const worldOf = () => {
  const answers: { progress: () => Progress; read: () => Read; yields: () => void } = {
    progress: () => GOOD_PROGRESS,
    read: () => EMPTY_READ,
    yields: () => undefined,
  };
  const drain: Drain = createDrain({
    reads: { run: async () => Promise.resolve(answers.read()) },
    liquidity: {
      progress: () => answers.progress(),
      learn: async () => Promise.reject(new Error('no run in this test')),
      consume: async () => Promise.reject(new Error('no run in this test')),
    },
    learner: STORE_LEARNER,
    yieldMacrotask: async () => {
      answers.yields();
      return Promise.resolve();
    },
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  const drained = async (): Promise<string | null> => {
    drain.trigger();
    await settle();
    return drain.lastError();
  };
  return { answers, drain, drained };
};

describe('drain last error', () => {
  it('a failed progress sets its code, and the next clean drain sets null', async () => {
    const { answers, drained } = worldOf();
    answers.progress = () => refused('disk I/O error');
    expect(await drained()).toBe('store.read');
    answers.progress = () => GOOD_PROGRESS;
    expect(await drained()).toBeNull();
  });

  it('a failed heavy read sets its code and no path of its detail, an unparsed one liquidity.read_failed, and the next clean drain sets null', async () => {
    const { answers, drained } = worldOf();
    expect(await drained()).toBeNull();
    answers.read = () =>
      refused('heavy read liquidity.unconsumed: cannot open C:\\Users\\someone\\state-poe1.db');
    expect(await drained()).toBe('store.read');
    answers.read = () => ({ ok: true, value: 'not rows' });
    expect(await drained()).toBe('liquidity.read_failed');
    answers.read = () => EMPTY_READ;
    expect(await drained()).toBeNull();
  });

  it('a thrown loop sets liquidity.drain_failed, and the next clean drain sets null', async () => {
    const { answers, drained } = worldOf();
    answers.yields = () => {
      throw new Error('the loop broke');
    };
    expect(await drained()).toBe('liquidity.drain_failed');
    answers.yields = () => undefined;
    expect(await drained()).toBeNull();
  });

  it('the status keeps its three members while an error is held', async () => {
    const { answers, drain, drained } = worldOf();
    answers.read = () => refused('SQLITE_IOERR');
    expect(await drained()).toBe('store.read');
    expect(drain.status()).toEqual({ backlog: 0, unreadable: 0, stuck: null });
  });
});
