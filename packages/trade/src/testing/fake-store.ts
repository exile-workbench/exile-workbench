// A scriptable bank store (R22, R24): records every putDurable and put, answers reads and saves as scripted.
import type { Result } from '@exile-workbench/contracts';
import type { BankStoreReadError } from '../bank/store-port.ts';
import type { RawRows, RowKey } from '../bank/types.ts';
import type { FakeClock } from './fake-clock.ts';

/** `'reject'` = a store write error, `{ delayMs }` = resolves after that long on the fake clock, `'never'` = hangs. */
export type PutDurableBehaviour = 'ok' | 'reject' | { readonly delayMs: number } | 'never';

type FakeStoreCall = {
  readonly kind: 'putDurable' | 'put';
  readonly row: RowKey;
  readonly json: string;
  /** The monotonic instant of the call, `null` when the store has no clock. */
  readonly atMs: number | null;
};

export type FakeStore = {
  readRows: () => Result<RawRows, BankStoreReadError>;
  putDurable: (row: RowKey, json: string) => Promise<void>;
  put: (row: RowKey, json: string) => void;
  readonly calls: readonly FakeStoreCall[];
  /** Answers of the next reads, in order. Once used up, every read answers the empty rows. */
  scriptRead: (results: readonly Result<RawRows, BankStoreReadError>[]) => void;
  /** Behaviours of the next putDurable calls, in order. Once used up, the `behaviour` option answers, else every call resolves at once. */
  scriptPutDurable: (behaviours: readonly PutDurableBehaviour[]) => void;
};

const EMPTY_ROWS: RawRows = { snapshots: {}, histories: {}, incidents: {} } as const;

const WRITE_ERROR = { code: 'store.write', detail: 'scripted failure' } as const;

// The shape S5's MetaWriteError rejects with (X13): an Error carrying the store error.
const writeRejection = (): Error =>
  Object.assign(new Error(`${WRITE_ERROR.code}: ${WRITE_ERROR.detail}`), {
    name: 'MetaWriteError',
    storeError: WRITE_ERROR,
  });

const settle = async (
  behaviour: PutDurableBehaviour,
  clock: FakeClock | undefined,
): Promise<void> => {
  if (behaviour === 'ok') {
    return;
  }
  if (behaviour === 'reject') {
    throw writeRejection();
  }
  if (behaviour === 'never') {
    return new Promise<void>(() => undefined);
  }
  if (clock === undefined) {
    throw new Error(
      'createFakeStore: a delayMs behaviour needs the fake clock. Fix: pass { clock }.',
    );
  }
  const { delayMs } = behaviour;
  return new Promise<void>((resolve) => {
    clock.mono.setTimer(delayMs, resolve);
  });
};

export const createFakeStore = (
  opts: {
    clock?: FakeClock;
    /** Behaviour of the putDurable call at 0-based `callIndex` once the scripted list is used up. */
    behaviour?: (callIndex: number) => PutDurableBehaviour;
  } = {},
): FakeStore => {
  const calls: FakeStoreCall[] = [];
  const reads: Result<RawRows, BankStoreReadError>[] = [];
  const behaviours: PutDurableBehaviour[] = [];
  const atMs = (): number | null => opts.clock?.mono.now() ?? null;
  let durableCalls = 0;

  return {
    calls,
    readRows: () => reads.shift() ?? { ok: true, value: EMPTY_ROWS },
    putDurable: async (row, json) => {
      calls.push({ kind: 'putDurable', row, json, atMs: atMs() });
      const callIndex = durableCalls;
      durableCalls += 1;
      return settle(behaviours.shift() ?? opts.behaviour?.(callIndex) ?? 'ok', opts.clock);
    },
    put: (row, json) => {
      calls.push({ kind: 'put', row, json, atMs: atMs() });
    },
    scriptRead: (results) => {
      reads.push(...results);
    },
    scriptPutDurable: (next) => {
      behaviours.push(...next);
    },
  };
};
