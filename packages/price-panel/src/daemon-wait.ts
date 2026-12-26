// The daemon wait (S16 R35, amended 09.12.2026): after an ask main answered "the daemon is starting", one `/ew/status` read a second on the renderer's clock until it answers 200 (ready: the door re-asks once), the daemon fails, 180 reads pass, or the door stops it. One read in flight at a time. Exports createDaemonWait.
import type { Clock } from './limits.ts';
import { daemonDownOf, type PriceReply } from './panel-state.ts';

/** Runs a promise nobody awaits, its rejection handed to `onError`. */
export const detach = (promise: Promise<unknown>, onError: (e: unknown) => void): void => {
  promise.catch(onError);
};

/** S16 R26's ready bound, in the clock's one-second ticks. */
const MAX_READS = 180;
const HTTP_OK = 200;

type WaitEnds = { readonly ready: () => void; readonly gaveUp: () => void };

type DaemonWait = {
  /** Starts the reads, ending any earlier ones: `ready` once when the daemon answers, `gaveUp` after the last read. */
  readonly start: (ends: WaitEnds) => void;
  readonly stop: () => void;
};

export const createDaemonWait = (deps: {
  /** One `/ew/status` read as the door's reply (a throw is already no answer). */
  readonly read: () => Promise<PriceReply>;
  readonly clock: Clock;
  /** A newer state to draw (the elapsed time, a restart's attempt, a failure). */
  readonly onState: (reply: PriceReply) => void;
  /** A read that threw past its own catch: drawn as a fault, never lost. */
  readonly onError: (e: unknown) => void;
}): DaemonWait => {
  let timer: number | null = null;
  let generation = 0;
  let reads = 0;
  let reading = false;

  const stop = (): void => {
    if (timer !== null) {
      deps.clock.stop(timer);
      timer = null;
    }
    generation += 1;
    reading = false;
  };

  const readOnce = async (mine: number, ends: WaitEnds): Promise<void> => {
    reading = true;
    reads += 1;
    const reply = await deps.read();
    if (mine !== generation) {
      return;
    }
    reading = false;
    if (reply.kind === 'answer' && reply.httpStatus === HTTP_OK) {
      stop();
      ends.ready();
      return;
    }
    const down = daemonDownOf(reply);
    if (down?.state === 'failed') {
      stop();
      deps.onState(reply);
      return;
    }
    if (down !== null) {
      deps.onState(reply);
    }
    if (reads >= MAX_READS) {
      stop();
      ends.gaveUp();
    }
  };

  const start = (ends: WaitEnds): void => {
    stop();
    reads = 0;
    const mine = generation;
    timer = deps.clock.every(() => {
      if (!reading) {
        detach(readOnce(mine, ends), deps.onError);
      }
    });
  };

  return { start, stop };
};
