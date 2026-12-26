// S21 R12: a caller's admission hooks run inside the bank's flow, so each is guarded here: a throw is logged once and changes no grant.
import type { AcquireHooks, BankLog, BankRequest } from './types.ts';

export type GuardedHooks = {
  readonly onAdmitted: (waitMs: number) => void;
  readonly onGranted: () => void;
};

const guarded =
  (log: BankLog, req: BankRequest, hook: keyof AcquireHooks) =>
  (call: () => void): void => {
    try {
      call();
    } catch (error) {
      log.warn({
        event: 'bank.hook-failed',
        hook,
        family: req.family,
        origin: req.origin,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  };

/** The hooks of one acquire, each a no-op when absent and never throwing. */
export const guardHooks = (
  log: BankLog,
  req: BankRequest,
  hooks: AcquireHooks | undefined,
): GuardedHooks => {
  const admitted = guarded(log, req, 'onAdmitted');
  const granted = guarded(log, req, 'onGranted');
  return {
    onAdmitted: (waitMs) => {
      admitted(() => hooks?.onAdmitted?.(waitMs));
    },
    onGranted: () => {
      granted(() => hooks?.onGranted?.());
    },
  };
};
