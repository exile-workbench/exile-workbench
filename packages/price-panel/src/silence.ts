// Whether the daemon still lives while an ask waits (S20 R27). A run has no deadline (S4 R46), so silence alone ends nothing:
// after 15 s with no progress the daemon's status is read, and only one that does not answer it twice in a row is hung: watchSilence.
import { detach } from './daemon-wait.ts';
import type { Clock } from './limits.ts';

/** In the clock's one-second ticks; also how long the status read itself may hang. */
const SILENT_TICKS = 15;
/** A busy daemon may miss one read, and the ask it answers may be paid for: two in a row are needed. */
const FAILED_READS = 2;

export type SilenceWatch = {
  /** The daemon was heard (a progress frame): the count starts over. */
  readonly heard: () => void;
  readonly stop: () => void;
};

/** The status reads of one silence: `failed` after the second in a row with no answer. */
const statusReads = (alive: () => Promise<boolean>, failed: () => void) => {
  let misses = 0;
  // The read out, by number: one given up on is no news when it ends after all.
  let out: number | null = null;
  let reads = 0;
  const miss = (): void => {
    out = null;
    misses += 1;
    if (misses === FAILED_READS) {
      failed();
    }
  };
  return {
    /** Gives up on a read still out, then sends the next. */
    next: async (): Promise<void> => {
      if (out !== null) {
        miss();
      }
      if (misses === FAILED_READS) {
        return;
      }
      reads += 1;
      const mine = reads;
      out = mine;
      const answered = await alive();
      if (out !== mine) {
        return;
      }
      if (answered) {
        out = null;
        misses = 0;
      } else {
        miss();
      }
    },
    heard: (): void => {
      misses = 0;
    },
  };
};

export const watchSilence = (deps: {
  readonly clock: Clock;
  /** One status read: true when the daemon answered it. */
  readonly alive: () => Promise<boolean>;
  readonly hung: () => void;
}): SilenceWatch => {
  let silent = 0;
  let over = false;
  const stop = (): void => {
    if (!over) {
      over = true;
      deps.clock.stop(timer);
    }
  };
  const end = (): void => {
    if (!over) {
      stop();
      deps.hung();
    }
  };
  const reads = statusReads(deps.alive, end);
  const timer = deps.clock.every(() => {
    silent += 1;
    if (silent === SILENT_TICKS) {
      silent = 0;
      detach(reads.next(), end);
    }
  });
  return {
    heard: () => {
      silent = 0;
      reads.heard();
    },
    stop,
  };
};
