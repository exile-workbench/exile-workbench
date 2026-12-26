// Stub for APT's @/web/background/Prices in the core bundle (S23 R4): poe.ninja is the daemon's (R25), never APT's.
/** APT's usePoeninja: no rate, no line, no download. */
type ChaosValue = { readonly min: number; readonly max: number; readonly currency: 'chaos' };

type AptPoeninja = {
  readonly xchgRate: { readonly value: undefined };
  readonly findPriceByQuery: () => null;
  readonly autoCurrency: (value: number) => ChaosValue;
  readonly queuePricesFetch: () => void;
  readonly initialLoading: () => boolean;
};

export const usePoeninja = (): AptPoeninja => ({
  xchgRate: { value: undefined },
  findPriceByQuery: () => null,
  autoCurrency: (value) => ({ min: value, max: value, currency: 'chaos' }),
  queuePricesFetch: () => undefined,
  initialLoading: () => false,
});
