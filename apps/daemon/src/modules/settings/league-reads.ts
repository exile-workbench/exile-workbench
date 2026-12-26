// The league watch's read schedule (S16 R36, A1): a read at register, then the next one after LEAGUE_READ_EVERY_MS,
// or LEAGUE_RETRY_AFTER_FAILURE_MS after a failed read, until stop.

/**
 * Review W1: every 5 minutes. The client's memo (`packages/trade/src/client/cache.ts`, S3 R26 amendment of 10.12.2026)
 * holds a list with a challenge league 3 600 000 ms, one without 300 000 ms: before a league opens each read is a GGG
 * request (12 an hour per game, family `trade-data`), after it one an hour.
 */
export const LEAGUE_READ_EVERY_MS = 300_000;

/**
 * Review N3: after a failed read. The memo holds no fresh list then, so each read is a GGG request: once an hour,
 * not twelve times. Review W3 (amendment of 10.12.2026): only once a challenge league is held; before, a failed read
 * is retried after LEAGUE_READ_EVERY_MS, the same 12 an hour per game as the good reads.
 */
export const LEAGUE_RETRY_AFTER_FAILURE_MS = 3_600_000;

export type LeagueReadDeps = {
  /** True when every read that asked the site got its list (a module that is off asks nothing and counts as good). */
  readonly refresh: () => Promise<boolean>;
  readonly setTimer: (ms: number, fn: () => void) => () => void;
  /** The watch's `awaitingChallenge`, asked after each failed read. */
  readonly awaitingChallenge: () => boolean;
  readonly onError: (error: unknown) => void;
};

/** Starts the reads; the answer stops them (a read in flight finishes, no next timer is set). */
export const scheduleLeagueReads = (deps: LeagueReadDeps): (() => void) => {
  const state = { stopped: false, cancel: (): void => undefined };
  const cycle = async (): Promise<void> => {
    let good = false;
    try {
      good = await deps.refresh();
    } finally {
      // Review S2: a failed or throwing read still sets the next one.
      if (!state.stopped) {
        state.cancel = deps.setTimer(
          good || deps.awaitingChallenge() ? LEAGUE_READ_EVERY_MS : LEAGUE_RETRY_AFTER_FAILURE_MS,
          () => {
            cycle().catch(deps.onError);
          },
        );
      }
    }
  };
  cycle().catch(deps.onError);
  return () => {
    state.stopped = true;
    state.cancel();
  };
};
