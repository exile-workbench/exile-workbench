// The isolation guard of the overlay simulator: a desktop scenario shows windows, takes focus and sends real keys, so it
// runs only inside Windows Sandbox: EW_SIM_ISOLATED=1 and the sandbox's own user, both required, so a host shell with
// the flag set by accident still refuses.
import { userInfo } from 'node:os';

export const ISOLATED_FLAG = 'EW_SIM_ISOLATED';

/** The account Windows Sandbox logs its guest on as. */
export const SANDBOX_USER = 'WDAGUtilityAccount';

export const ISOLATION_REFUSAL = `refused: this scenario shows windows, takes focus and sends real keys; it runs only inside Windows Sandbox (${ISOLATED_FLAG}=1 and user ${SANDBOX_USER}, apps/overlay/sim/README.md)`;

export type Env = Readonly<Record<string, string | undefined>>;

export const isIsolated = (env: Env, user: string = userInfo().username): boolean =>
  env[ISOLATED_FLAG] === '1' && user.toLowerCase() === SANDBOX_USER.toLowerCase();

/** Throws unless inside the sandbox: every window, focus and key path calls this first. */
export const assertIsolated = (env: Env): void => {
  if (!isIsolated(env)) {
    throw new Error(ISOLATION_REFUSAL);
  }
};
