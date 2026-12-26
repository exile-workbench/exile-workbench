// refusalOfMissingView (S8 R19, R21): S1's refusal of a view with no rates, worded as page-price-item-poe2.json words it.
import type { Game } from '@exile-workbench/contracts';
import type { ExchangeRefusal, NinjaView } from './types.ts';

type Missing = Extract<NinjaView, { kind: 'missing' }>;
type RateId = 'divine' | 'exalted';

/** A fill's download after its hold ends, added to the hold left (R19). */
const FILL_DOWNLOAD_MS = 30000;

/** The overview a run of the game reads; PoE2's words are page-price-item-poe2.json's (S23 W3: PoE1 says PoE1). */
const GAME_NAME = { poe1: 'PoE1', poe2: 'PoE2' } as const satisfies Record<Game, string>;
const overviewOf = (game: Game): string => `no servable ${GAME_NAME[game]} overview of the league`;

const NO_OVERVIEW = 'no servable PoE2 overview of the league';

const WHY = {
  'no-pass': NO_OVERVIEW,
  'too-old': NO_OVERVIEW,
  unreadable: 'the newest PoE2 pass does not read',
  disabled: 'poe.ninja downloads are off',
} as const satisfies Record<Exclude<Missing['reason'], 'no-league' | 'store-unavailable'>, string>;

export const noRatesRefusal = (
  missing: RateId[],
  why?: string,
  game: Game = 'poe2',
): ExchangeRefusal => ({
  reason: 'no-rates',
  missing,
  text: `no fresh ${game} rates (${missing.join(', ')}): ${why ?? overviewOf(game)}`,
});

/** Review W1 (amendment 11.12.2026): the job retries an unlisted league at its 300000 ms pass hold. */
const UNLISTED = 'poe.ninja does not list the league yet, asked again every 5 min';

const whyOf = (view: Missing, reason: keyof typeof WHY): string => {
  if (view.fill === 'unlisted') {
    return UNLISTED;
  }
  if (view.fill === 'under-way' && view.fillWaitMs !== null) {
    const seconds = Math.ceil((Math.max(view.fillWaitMs, 0) + FILL_DOWNLOAD_MS) / 1000);
    return `PoE2 rates are downloading, ready in about ${String(seconds)} s`;
  }
  return WHY[reason];
};

export const refusalOfMissingView = (
  view: Missing,
): ExchangeRefusal | { readonly reason: 'no-league' } => {
  const { reason } = view;
  if (reason === 'no-league') {
    return { reason };
  }
  if (reason === 'store-unavailable') {
    return { reason, text: `the poe2 archive is unavailable: ${view.storeReason ?? ''}` };
  }
  return noRatesRefusal(['divine', 'exalted'], whyOf(view, reason));
};
