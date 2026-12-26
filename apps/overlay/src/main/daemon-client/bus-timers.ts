// The bus's numbered timers over the clock adapter's cancellable `after`, moved out of mount.ts unchanged (its line cap).
import type { Clock } from '../../adapters/clock.ts';
import type { createDaemonBus } from './bus.ts';

/** The bus's numbered timers over the clock adapter's cancellable `after`. */
export const timerTable = (
  clock: Pick<Clock, 'after'>,
): Pick<Parameters<typeof createDaemonBus>[0], 'setTimer' | 'clearTimer'> => {
  const cancels = new Map<number, () => void>();
  const ids = { next: 1 };
  return {
    setTimer: (run, ms) => {
      const id = ids.next;
      ids.next += 1;
      cancels.set(
        id,
        clock.after(ms, () => {
          cancels.delete(id);
          run();
        }),
      );
      return id;
    },
    clearTimer: (id) => {
      cancels.get(id)?.();
      cancels.delete(id);
    },
  };
};
