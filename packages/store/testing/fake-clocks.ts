// Hand-driven clocks for store tests (S5 R24): wall time moves freely, monotonic time only forward, timers fire on monotonic time.
import type { StoreClocks } from '../src/deps.ts';

type Timer = {
  readonly dueMs: number;
  readonly seq: number;
  readonly fn: () => void;
};

export class FakeWallClock {
  private now: number;

  public constructor(startMs = 0) {
    this.now = startMs;
  }

  public nowMs(): number {
    return this.now;
  }

  public set(ms: number): void {
    this.now = ms;
  }

  /** A negative step is a wall clock stepping back. */
  public advance(ms: number): void {
    this.now += ms;
  }
}

export class FakeMonoClock {
  private now = 0;
  private nextSeq = 0;
  private hopCount = 0;
  private readonly timers = new Set<Timer>();

  public monoMs(): number {
    return this.now;
  }

  public setTimeout(fn: () => void, ms: number): () => void {
    const timer: Timer = { dueMs: this.now + Math.max(0, ms), seq: this.nextSeq, fn };
    this.nextSeq += 1;
    this.timers.add(timer);
    return () => {
      this.timers.delete(timer);
    };
  }

  public pending(): number {
    return this.timers.size;
  }

  /** The store's macrotask hop, a microtask here; counted so a test sees the hop went through the clocks. */
  public async hop(): Promise<void> {
    this.hopCount += 1;
    return Promise.resolve();
  }

  public hops(): number {
    return this.hopCount;
  }

  /** Fires every timer due up to now + ms in due order, timers set by a firing timer included. */
  public advance(ms: number): void {
    const target = this.targetOf(ms);
    for (let timer = this.nextDue(target); timer !== undefined; timer = this.nextDue(target)) {
      this.fire(timer);
    }
    this.now = target;
  }

  /** As `advance`, and lets pending microtasks run after each fired timer. */
  public async advanceAsync(ms: number): Promise<void> {
    const target = this.targetOf(ms);
    for (let timer = this.nextDue(target); timer !== undefined; timer = this.nextDue(target)) {
      this.fire(timer);
      await Promise.resolve();
    }
    this.now = target;
  }

  private targetOf(ms: number): number {
    if (Number.isNaN(ms) || ms < 0) {
      throw new RangeError(`the monotonic clock never goes backwards: advance(${String(ms)})`);
    }
    return this.now + ms;
  }

  private nextDue(target: number): Timer | undefined {
    let first: Timer | undefined;
    for (const timer of this.timers) {
      if (
        timer.dueMs <= target &&
        (first === undefined ||
          timer.dueMs < first.dueMs ||
          (timer.dueMs === first.dueMs && timer.seq < first.seq))
      ) {
        first = timer;
      }
    }
    return first;
  }

  private fire(timer: Timer): void {
    this.timers.delete(timer);
    this.now = timer.dueMs;
    timer.fn();
  }
}

export const fakeStoreClocks = (wall: FakeWallClock, mono: FakeMonoClock): StoreClocks => ({
  nowMs: () => wall.nowMs(),
  monoMs: () => mono.monoMs(),
  setTimeout: (fn, ms) => mono.setTimeout(fn, ms),
  // A counted microtask stands in for the hop; a test of AC54's ordering is @layer module and passes the real one.
  yieldMacrotask: async () => mono.hop(),
});
