// Auto-copy (S6 R31, S4 R35, S20 R28): after an ok or insufficient answer with a price, `<shown.price> <shown.unit>` (a
// stack's price of one with the digits it needs) goes onto the
// clipboard through main's `set-clipboard`, only when the user turned it on and never for a cached re-open.
import {
  parseJson,
  PriceAnswerSchema,
  type PriceAnswer,
  type ShownUnit,
} from '@exile-workbench/contracts';
import type { PriceReply } from './panel-state.ts';

export type AutoCopyOptions = {
  /** The user's `suggestAutoCopy` setting. */
  readonly suggestAutoCopy: boolean;
  /** True when the user asked for this answer again (the refresh button): a cached answer then copies too. */
  readonly askedAgain: boolean;
  /** S21 R25: the game's word for a unit (the adapter's `unitName`); the unit itself when absent. */
  readonly unitName?: (unit: ShownUnit) => string;
};

const HTTP_OK = 200;
/** Digits that count in a copied price of one: 1.04, 15.5, 0.0551 (review W6: within 0.5 % at any size). */
const DIGITS = 3;
/** From here every whole digit is kept: 1235, never 1230. */
const WHOLE_FROM = 100;
/** Under it a decimal would need two zeros first: the note's ratio form, `1/<n>` within 0.5 %. */
const RATIO_BELOW = 0.01;

/**
 * A stack copies the price of ONE item with the digits it needs, in the card's unit, never the card's
 * rounding: three significant digits, every whole digit from 100, a ratio `1/<n>` under 0.01 (a note such as
 * `~price 2/35 chaos` is GGG's own form, the market-mechanics notes). Null, so the card's number is copied, when
 * the unit has no rate or the price is not above zero.
 */
const oneOfStack = (answer: PriceAnswer): string | null => {
  const { price, rates, shown } = answer;
  const rate = shown.unit === 'chaos' ? 1 : rates[shown.unit];
  if (price === null || rate === undefined) {
    return null;
  }
  const one = price.amount / rate;
  if (!Number.isFinite(one) || one <= 0) {
    return null;
  }
  if (one < RATIO_BELOW) {
    return `1/${String(Math.round(1 / one))}`;
  }
  return String(one >= WHOLE_FROM ? Math.round(one) : Number(one.toPrecision(DIGITS)));
};

/** The text auto-copy writes for a reply, null when R31 copies nothing. */
const autoCopyText = (answer: PriceReply, opts: AutoCopyOptions): string | null => {
  if (!opts.suggestAutoCopy || answer.kind !== 'answer' || answer.httpStatus !== HTTP_OK) {
    return null;
  }
  const parsed = parseJson(answer.text, PriceAnswerSchema, 'PriceAnswer');
  if (!parsed.ok) {
    return null;
  }
  const { status, shown, cached, partial, trash } = parsed.value;
  const priced = status === 'ok' || status === 'insufficient_data';
  // A partial price (modifier lines left out) is never put on the clipboard; 23.12.2026: nor
  // is the price of a trash item.
  const isLeftAlone = partial === true || trash === true;
  if (!priced || shown.price === null || isLeftAlone || (cached && !opts.askedAgain)) {
    return null;
  }
  const amount = parsed.value.stack === undefined ? String(shown.price) : oneOfStack(parsed.value);
  return `${amount ?? String(shown.price)} ${opts.unitName?.(shown.unit) ?? shown.unit}`;
};

/** Puts the shown price and unit through `setClipboard` when R31 says so and answers the text, otherwise null. */
export const maybeAutoCopy = (
  answer: PriceReply,
  opts: AutoCopyOptions,
  setClipboard: (text: string) => void,
): string | null => {
  const text = autoCopyText(answer, opts);
  if (text !== null) {
    setClipboard(text);
  }
  return text;
};
