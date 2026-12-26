// The meta.put coalescing map (S5 R17, timers table): one pending value per key, the newest wins, one queued op per key.

export type Pending = {
  readonly value: string;
  /** Rises with every value handed for the key, so a write knows whether a newer one came after it. */
  readonly seq: number;
};

export type Coalescer = {
  /** Holds `value` as the key's newest. True when no op is queued for the key yet: the caller queues one. */
  readonly offer: (key: string, value: string) => boolean;
  /** The newest value for the key, read by its op when it runs. */
  readonly current: (key: string) => Pending | undefined;
  /**
   * Ends the key's write that covered `seq` (committed, or failed for good). True when a newer value
   * came in after it: the key keeps its queued slot and the caller queues one more op.
   */
  readonly finish: (key: string, seq: number) => boolean;
  /** Keys with a value not yet committed or given up. */
  readonly size: () => number;
  /** Those keys. */
  readonly keys: () => readonly string[];
};

export const createCoalescer = (): Coalescer => {
  const pending = new Map<string, Pending>();
  let nextSeq = 0;
  return {
    offer: (key, value) => {
      const queued = pending.has(key);
      nextSeq += 1;
      pending.set(key, { value, seq: nextSeq });
      return !queued;
    },
    current: (key) => pending.get(key),
    finish: (key, seq) => {
      const slot = pending.get(key);
      if (slot === undefined) {
        return false;
      }
      if (slot.seq > seq) {
        return true;
      }
      pending.delete(key);
      return false;
    },
    size: () => pending.size,
    keys: () => [...pending.keys()],
  };
};
