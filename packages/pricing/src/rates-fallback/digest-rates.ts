// digestRatesOf (S37 R4): one league's chaos and exalted per divine from GGG's hourly currency-exchange digest, read off the
// volume-weighted ratio of the anchor pairs only; null when the league is absent or too thin to read.
import type { CxDigest, CxDigestMarket } from '@exile-workbench/contracts';

/** The base type ids of the three anchors (`pob2: Data/CurrencyNames.lua`). */
export const DIGEST_IDS = {
  divine: 'Metadata/Items/Currency/CurrencyModValues',
  exalted: 'Metadata/Items/Currency/CurrencyAddModToRare',
  chaos: 'Metadata/Items/Currency/CurrencyRerollRare',
} as const;

/** R4: a side of a pair is read only when at least this much of it traded in the hour. */
const MIN_PAIR_VOLUME = 2;

export type DigestRates = { readonly chaosPerDivine: number; readonly exaltedPerDivine: number };

type Anchor = (typeof DIGEST_IDS)[keyof typeof DIGEST_IDS];

const readable = (volume: number | undefined): volume is number =>
  volume !== undefined && Number.isFinite(volume) && volume >= MIN_PAIR_VOLUME;

/** `b` per `a` in the league's market of exactly these two ids, in either order; null when absent or too thin. */
const pairRate = (markets: readonly CxDigestMarket[], a: Anchor, b: Anchor): number | null => {
  const market = markets.find(
    (m) => m.market_pair.length === 2 && m.market_pair.includes(a) && m.market_pair.includes(b),
  );
  const volumeA = market?.volume_traded[a];
  const volumeB = market?.volume_traded[b];
  return readable(volumeA) && readable(volumeB) ? volumeB / volumeA : null;
};

export const digestRatesOf = (digest: CxDigest, league: string): DigestRates | null => {
  const markets = digest.markets.filter((m) => m.league === league);
  const exaltedPerDivine = pairRate(markets, DIGEST_IDS.divine, DIGEST_IDS.exalted);
  if (exaltedPerDivine === null) {
    return null;
  }
  const direct = pairRate(markets, DIGEST_IDS.divine, DIGEST_IDS.chaos);
  const viaExalted = pairRate(markets, DIGEST_IDS.exalted, DIGEST_IDS.chaos);
  const chaosPerDivine = direct ?? (viaExalted === null ? null : viaExalted * exaltedPerDivine);
  return chaosPerDivine === null ? null : { chaosPerDivine, exaltedPerDivine };
};
