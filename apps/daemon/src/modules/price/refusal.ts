// The price module's refusals (S6 R22): S1's PriceRefusal with its HTTP status from S1's table.
import {
  PRICE_REFUSAL_STATUS,
  type PriceRefusal,
  type PriceRefusalReason,
  type Spend,
} from '@exile-workbench/contracts';

/** S38 R18: most often no contact is stored yet, and Configure says so (S38 R16). */
export const TRADE_OFF_TEXT =
  'the trade module is off: Configure, from the tray icon, says what it needs';

/** One refusal ready to send: S1's status of the reason and the wire body. */
export type RefusalReply = {
  readonly status: 400 | 429 | 502 | 503;
  readonly body: PriceRefusal;
};

/**
 * S1 R17: a 429 carries `retryAfterSec = max(1, ceil(retryAfterMs / 1000))`. A 429 whose cause named no wait waits
 * the least second, so the schema's 429 rule always holds and the answer is never a 500 (in-game 01.11 D1).
 */
export const refusalReply = (
  reason: PriceRefusalReason,
  error: string,
  run: { readonly retryAfterMs?: number | null; readonly spend?: Spend | undefined } = {},
): RefusalReply => {
  const { retryAfterMs = null, spend } = run;
  const status = PRICE_REFUSAL_STATUS[reason];
  // S1 R17: `spend` on every refusal of a run that paid.
  const body: PriceRefusal = {
    ok: false,
    error,
    reason,
    ...(spend === undefined ? {} : { spend }),
  };
  if (status !== 429) {
    return { status, body };
  }
  const waitMs = retryAfterMs !== null && Number.isFinite(retryAfterMs) ? retryAfterMs : 0;
  return { status, body: { ...body, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) } };
};
