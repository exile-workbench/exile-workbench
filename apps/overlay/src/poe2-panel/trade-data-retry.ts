// Trade-data retry (S6 R7): on a cold start the daemon may not be up when EE2 loads the trade data once, so a failed load retries, first after 5000 ms, each wait x1.5 capped at 60000 ms, at most 20 attempts; ee2/0005 calls this from EE2's loadTradeData.

/** What the retry needs from EE2: one load that answers whether the lookups are installed, and a timer. */
type TradeDataRetryPorts = {
  /** One trade-data load. True = loaded and the lookups installed, false = failed. */
  readonly attempt: () => Promise<boolean>;
  /** Resolves after `ms`. */
  readonly wait: (ms: number) => Promise<void>;
};

/** The first attempt's result (EE2 awaits it as stock does) and the whole run's, retries included. */
type TradeDataLoad = {
  readonly first: Promise<boolean>;
  readonly settled: Promise<boolean>;
};

const FIRST_WAIT_MS = 5000;
const WAIT_FACTOR = 1.5;
const MAX_WAIT_MS = 60_000;
const MAX_ATTEMPTS = 20;

/** The wait before attempt `next` (2-based): 5000 ms, then x1.5 each, capped at 60000 ms. */
const waitBefore = (next: number): number =>
  Math.min(FIRST_WAIT_MS * WAIT_FACTOR ** (next - 2), MAX_WAIT_MS);

const retryAfter = async (ports: TradeDataRetryPorts): Promise<boolean> => {
  for (let next = 2; next <= MAX_ATTEMPTS; next += 1) {
    await ports.wait(waitBefore(next));
    if (await ports.attempt()) {
      return true;
    }
  }
  return false;
};

/** Starts the load: the first attempt now, on its failure the retries in the background. */
export const loadTradeDataWithRetry = (ports: TradeDataRetryPorts): TradeDataLoad => {
  const first = ports.attempt();
  const settled = first.then(async (loaded) => loaded || retryAfter(ports));
  return { first, settled };
};
