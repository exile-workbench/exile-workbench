// S37 R1, R5, R6, R9, R10, R13: the rate table a PoE2 run reads when poe.ninja has none: the held digest hour while
// servable, else the held live exchange read while servable, else why each is missing. Pure: the daemon holds the state.
import type { CxDigest, RatesFrom } from '@exile-workbench/contracts';
import { rebasedWarning } from '../ninja/rebase.ts';
import { refusalOfMissingView } from '../ninja/refusal.ts';
import type { NinjaView, RateTable } from '../ninja/types.ts';
import { digestRatesOf, type DigestRates } from './digest-rates.ts';
import { MIN_EXCHANGE_OFFERS, type ExchangeRate } from './exchange-rate.ts';

const HOUR_MS = 3_600_000;

/** R5: a digest hour is served while less than this has passed since its end. */
export const DIGEST_SERVABLE_MS = 14_400_000;

/** R9: a live exchange read is served while younger than this. */
export const EXCHANGE_SERVABLE_MS = 900_000;

/** The digest hour the daemon holds: every league of one published hour (R3). */
export type HeldDigest = {
  readonly hourStartMs: number;
  readonly bodySha256: string;
  readonly digest: CxDigest;
};

/** The last live exchange refresh of a league (R7-R9): both rates, or why it failed. */
export type HeldExchange =
  | {
      readonly kind: 'read';
      readonly league: string;
      readonly downloadedMs: number;
      readonly bodySha256: string;
      readonly exaltedPerDivine: ExchangeRate;
      readonly chaosPerExalted: ExchangeRate;
    }
  | { readonly kind: 'failed'; readonly league: string; readonly cause: string };

export type FallbackHeld = {
  readonly digest: HeldDigest | null;
  readonly exchange: HeldExchange | null;
  /** S16 A16: the game's league epoch, null or absent with none: nothing recorded before it is servable. */
  readonly notBeforeMs?: number | null;
};

export type FallbackRates =
  | { readonly ok: true; readonly table: RateTable; readonly warning: string }
  | { readonly ok: false; readonly digestWhy: string; readonly exchangeWhy: string };

type Side = { readonly table: RateTable; readonly warning: string } | { readonly why: string };

const iso = (ms: number): string => new Date(ms).toISOString();

/** `20.12.2026 13:00 UTC`: the form a warning names an hour in. */
const utcText = (ms: number): string => {
  const [date = '', time = ''] = iso(ms).split('T');
  return `${date.split('-').toReversed().join('.')} ${time.slice(0, 5)} UTC`;
};

/** R6: chaos 1, divine and exalted from the source's two rates, every other currency unpriced (S4 R25). */
const tableOf = (rates: DigestRates, from: RatesFrom): RateTable => {
  const byId = new Map<string, number>([
    ['chaos', 1],
    ['divine', rates.chaosPerDivine],
    ['exalted', rates.chaosPerDivine / rates.exaltedPerDivine],
  ]);
  return { rateOf: (currency) => byId.get(currency) ?? null, from };
};

/** S16 A16: the reason a source recorded before the game's league epoch is not servable. */
const BEFORE_EPOCH = 'is from before the league list changed';

/** When the rates are read: the wall clock and the game's league epoch (S16 A16), null with none. */
type At = { readonly wallMs: number; readonly notBeforeMs: number | null };

const beforeEpoch = (stampMs: number, at: At): boolean => stampMs < (at.notBeforeMs ?? -Infinity);

const digestSide = (held: HeldDigest | null, league: string, at: At): Side => {
  if (held === null) {
    return { why: 'no hour held yet' };
  }
  const { wallMs } = at;
  const hourEnd = held.hourStartMs + HOUR_MS;
  // A16: an hour that started before the epoch holds trades of the economy the name meant before.
  if (beforeEpoch(held.hourStartMs, at)) {
    return { why: `the held hour (${iso(hourEnd)}) ${BEFORE_EPOCH}` };
  }
  if (wallMs - hourEnd >= DIGEST_SERVABLE_MS) {
    return { why: `the held hour (${iso(hourEnd)}) is older than 4 h` };
  }
  const rates = digestRatesOf(held.digest, league);
  if (rates === null) {
    return { why: `the newest held hour (${iso(hourEnd)}) has no market for ${league}` };
  }
  return {
    table: tableOf(rates, {
      source: 'cx-digest',
      downloadedMs: hourEnd,
      bodySha256: held.bodySha256,
    }),
    warning: `rates from the game's currency exchange, the hour to ${utcText(hourEnd)}: poe.ninja has no usable rates for ${league}`,
  };
};

const exchangeSide = (held: HeldExchange | null, league: string, at: At): Side => {
  if (held?.league !== league) {
    return { why: 'not read yet' };
  }
  if (held.kind === 'failed') {
    return { why: `the last read failed: ${held.cause}` };
  }
  if (beforeEpoch(held.downloadedMs, at)) {
    return { why: `the last read ${BEFORE_EPOCH}` };
  }
  if (at.wallMs - held.downloadedMs >= EXCHANGE_SERVABLE_MS) {
    return { why: 'the last read is older than 15 min' };
  }
  const { exaltedPerDivine, chaosPerExalted } = held;
  const offers = Math.min(exaltedPerDivine.kept, chaosPerExalted.kept);
  if (exaltedPerDivine.rate === null || chaosPerExalted.rate === null) {
    return { why: `${String(offers)} usable offers, ${String(MIN_EXCHANGE_OFFERS)} needed` };
  }
  const rates = {
    exaltedPerDivine: exaltedPerDivine.rate,
    chaosPerDivine: chaosPerExalted.rate * exaltedPerDivine.rate,
  };
  return {
    table: tableOf(rates, {
      source: 'trade-exchange',
      downloadedMs: held.downloadedMs,
      bodySha256: held.bodySha256,
    }),
    warning: `rates from ${String(offers)} live trade exchange offers at ${utcText(held.downloadedMs)}: neither poe.ninja nor the game's currency exchange has usable rates for ${league}`,
  };
};

/**
 * Review W3: a stored run priced on fallback rates is no cache hit once its source is past that source's servable
 * window, so a price cached on day one is not served for 48 h after poe.ninja is back. poe.ninja's rates never are.
 */
export const fallbackRatesStale = (from: RatesFrom, wallMs: number): boolean => {
  const windowMs = {
    'cx-digest': DIGEST_SERVABLE_MS,
    'trade-exchange': EXCHANGE_SERVABLE_MS,
    archived: null,
    held: null,
  }[from.source];
  return windowMs !== null && wallMs - from.downloadedMs >= windowMs;
};

/** R1's fallback part: the digest first, then the live exchange; neither from before the league epoch (S16 A16). */
export const fallbackRatesOf = (
  held: FallbackHeld,
  league: string,
  wallMs: number,
): FallbackRates => {
  const at = { wallMs, notBeforeMs: held.notBeforeMs ?? null };
  const digest = digestSide(held.digest, league, at);
  if ('table' in digest) {
    return { ok: true, ...digest };
  }
  const exchange = exchangeSide(held.exchange, league, at);
  if ('table' in exchange) {
    return { ok: true, ...exchange };
  }
  return { ok: false, digestWhy: digest.why, exchangeWhy: exchange.why };
};

const S8_PREFIX = 'no fresh poe2 rates (divine, exalted): ';

/** S8's own reason the view gives no table, without its refusal prefix. */
const ninjaWhyOf = (view: NinjaView): string => {
  if (view.kind === 'ready') {
    return 'the pass has no positive divine rate';
  }
  const refusal = refusalOfMissingView(view);
  return 'text' in refusal ? refusal.text.replace(S8_PREFIX, '') : 'no league';
};

/**
 * The run's rates (R1) and its market warnings (R10), or R13's refusal text naming all three sources. `text` is null
 * with no fallback at all (no rates-fallback module): the caller keeps its own S8 wording.
 */
export type RunRates =
  | { readonly ok: true; readonly rates: RateTable; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly text: string | null };

export const runRatesOf = (input: {
  readonly ninja: RateTable | null;
  readonly view: NinjaView;
  readonly fallback: FallbackRates | null;
}): RunRates => {
  const { ninja, view, fallback } = input;
  if (ninja !== null) {
    // S37 R11: rates off a table poe.ninja quoted in exalted say so.
    return {
      ok: true,
      rates: ninja,
      warnings: view.kind === 'ready' ? rebasedWarning(view.table) : [],
    };
  }
  if (fallback === null) {
    return { ok: false, text: null };
  }
  if (fallback.ok) {
    // R10 (review W2): the view's reason rides along (no servable overview, unreadable, downloads off); a refused
    // Currency answer is not in the view, so it reads as no servable overview.
    return {
      ok: true,
      rates: fallback.table,
      warnings: [`${fallback.warning} (poe.ninja: ${ninjaWhyOf(view)})`],
    };
  }
  return {
    ok: false,
    text: `${S8_PREFIX}poe.ninja: ${ninjaWhyOf(view)}; exchange digest: ${fallback.digestWhy}; trade exchange: ${fallback.exchangeWhy}`,
  };
};
