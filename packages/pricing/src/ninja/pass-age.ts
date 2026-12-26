// createPassAge (S8 R33): the monotonic time a league was of interest since its newest stored pass, null when not of interest.

/** A read keeps the league of interest this long (R9). */
const INTEREST_SPAN_MS = 2700000;

type PassAge = {
  /** A view read of the league at `monoMs`. */
  readonly markInterest: (monoMs: number) => void;
  /** PoE2 presence as read at `monoMs`: running holds interest until a later sample reads otherwise (R9). */
  readonly presence: (o: { readonly monoMs: number; readonly running: boolean }) => void;
  /** A pass of the league was stored at `monoMs`: the sum starts again. */
  readonly onPass: (monoMs: number) => void;
  readonly ageMs: (monoMs: number) => number | null;
};

export const createPassAge = (): PassAge => {
  /** Where the counted part of the open span starts (its first mark, or the newest pass inside it), `null` with none open. */
  let countedFromMs: number | null = null;
  /** The last read's span end: the open span ends there unless presence still runs. */
  let readEndsAtMs = 0;
  /** Presence as last sampled. */
  let running = false;
  /** Interest of the closed spans since the newest pass. */
  let owedMs = 0;

  const interested = (monoMs: number): boolean =>
    countedFromMs !== null && (running || monoMs <= readEndsAtMs);

  /** A span whose reads lapsed before `monoMs` counts up to its end, the gap after it does not. */
  const settle = (monoMs: number): void => {
    if (countedFromMs !== null && !interested(monoMs)) {
      owedMs += Math.max(0, readEndsAtMs - countedFromMs);
      countedFromMs = null;
    }
  };

  return {
    markInterest: (monoMs) => {
      settle(monoMs);
      countedFromMs ??= monoMs;
      readEndsAtMs = monoMs + INTEREST_SPAN_MS;
    },
    presence: (o) => {
      settle(o.monoMs);
      if (o.running) {
        countedFromMs ??= o.monoMs;
      } else if (running && countedFromMs !== null && readEndsAtMs < o.monoMs) {
        // Closed with no read span left: interest ends at this sample.
        owedMs += Math.max(0, o.monoMs - countedFromMs);
        countedFromMs = null;
      }
      running = o.running;
    },
    onPass: (monoMs) => {
      settle(monoMs);
      owedMs = 0;
      if (countedFromMs !== null) {
        countedFromMs = Math.max(countedFromMs, monoMs);
      }
    },
    ageMs: (monoMs) =>
      countedFromMs !== null && interested(monoMs) ? owedMs + (monoMs - countedFromMs) : null,
  };
};
