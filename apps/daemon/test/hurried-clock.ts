// A fast clock for a daemon whose test waits out a limit of the product: the limit stays the product's own on the daemon's clock and passes in a twentieth of the time. Test code only. Exports hurry (spawned-daemon.ts HURRIED preloads it in a daemon's process, a test calls it for a daemon in its own) and isBankPacing.
/* eslint-disable no-restricted-properties -- the whole job of this file is to replace the timer and the monotonic clock of a process */

const HURRY = 20;

/** Of the timers only the bank's own pacing: a deadline on a disk write or a request keeps its time, or a busy machine would miss it. */
export const isBankPacing = (): boolean =>
  new Error('who asks').stack?.includes('/bank/pump.ts') === true;

/** From here on this process's monotonic clock runs HURRY times faster, and so does each timer whose caller `isFast` takes. */
export const hurry = (isFast: () => boolean = () => true): void => {
  const realNow = performance.now.bind(performance);
  globalThis.setTimeout = new Proxy(globalThis.setTimeout, {
    apply: (timer, self, [fn, ms, ...args]: readonly unknown[]): unknown =>
      Reflect.apply(timer, self, [fn, Number(ms ?? 0) / (isFast() ? HURRY : 1), ...args]),
  });
  performance.now = () => realNow() * HURRY;
};
