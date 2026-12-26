// Stub for EE2's @/web/background/TradeData in the core bundle (S6 R14): no trade data offline, so EE2's init skips the live trade lookups and no retry timer starts.
type TradeData = {
  load: () => Promise<void>;
  error: { value: string };
  expressInterest: () => void;
  tradeItemData: { value: Map<string, unknown> };
  tradeStatData: { value: Map<string, unknown> };
  tradeStatDataSet: { value: Set<string> };
};

/** The members EE2's loadTradeData reads: load answers nothing and error is set, so it returns before any lookup is bound. */
export const useTradeData = (): TradeData => ({
  load: async () => Promise.resolve(),
  error: { value: 'stubbed: no trade data offline' },
  expressInterest: () => undefined,
  tradeItemData: { value: new Map() },
  tradeStatData: { value: new Map() },
  tradeStatDataSet: { value: new Set() },
});
