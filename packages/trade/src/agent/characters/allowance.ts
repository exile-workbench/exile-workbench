// S35 R7 (`old: Budget/AgentCharacterAllowance.cs:3-40`): one allowance for both games' character doors, at most 20 GGG
// calls in a rolling hour on the monotonic clock and one character request at a time. Memory only (the failure matrix).
const CHARACTER_CALLS_PER_HOUR = 20;
const WINDOW_MS = 3_600_000;

type CharacterAdmission =
  { readonly ok: true } | { readonly ok: false; readonly retryAfterSec: number };

export type CharacterAllowance = {
  readonly cap: typeof CHARACTER_CALLS_PER_HOUR;
  /** The calls GGG was asked for inside the window (`/v1/status.agent.characterCallsThisHour`). */
  readonly callsThisHour: () => number;
  /** R7: room for `need` more calls now, else the whole seconds until enough leave the window (at least 1). */
  readonly admit: (need: number) => CharacterAdmission;
  /** One call GGG was asked for; a refusal and a replayed half never come here. */
  readonly count: () => void;
  /** R7: one character request in flight; the next starts when the previous settles. */
  readonly exclusive: <T>(run: () => Promise<T>) => Promise<T>;
  /** Requests queued behind the one in flight (review W5: the door refuses a fifth waiting one). */
  readonly waiting: () => number;
};

export const createCharacterAllowance = (now: () => number): CharacterAllowance => {
  const instants: number[] = [];
  // An instant a whole window old has left it.
  const prune = (): void => {
    const at = now();
    while (instants.length > 0 && (instants[0] ?? at) <= at - WINDOW_MS) {
      instants.shift();
    }
  };
  let tail: Promise<unknown> = Promise.resolve();
  const queue = { entered: 0 };
  return {
    cap: CHARACTER_CALLS_PER_HOUR,
    callsThisHour: () => {
      prune();
      return instants.length;
    },
    admit: (need) => {
      prune();
      const over = instants.length + need - CHARACTER_CALLS_PER_HOUR;
      if (over <= 0) {
        return { ok: true };
      }
      // The `over`-th oldest call must leave first; a need above the cap waits a whole window.
      const leaves = (instants[over - 1] ?? now()) + WINDOW_MS;
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((leaves - now()) / 1000)) };
    },
    count: () => {
      prune();
      instants.push(now());
    },
    waiting: () => Math.max(0, queue.entered - 1),
    exclusive: async <T>(run: () => Promise<T>): Promise<T> => {
      queue.entered += 1;
      const settle = async (): Promise<T> => {
        try {
          return await run();
        } finally {
          queue.entered -= 1;
        }
      };
      const turn = tail.then(settle, settle);
      tail = turn.then(
        () => undefined,
        () => undefined,
      );
      return await turn;
    },
  };
};
