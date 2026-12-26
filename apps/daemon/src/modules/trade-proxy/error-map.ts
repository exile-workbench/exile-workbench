// S6 R24's table: every client outcome other than Ok as GGG's error shape `{ error: { code, message } }`, its status and headers.
import type { ClientError } from '@exile-workbench/trade';

/** A transport that was not ready (S27 R17) sent nothing. */
export const ONE_SENDER_MESSAGE = 'the connection to the trade site is not ready: nothing was sent';
export const NOT_SECURABLE_MESSAGE = 'instant buyout only: status must be securable';

/** One daemon answer that is not an Ok: the status, the extra headers and GGG's error body. */
export type ProxyRefusal = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: { readonly error: { readonly code: number; readonly message: string } };
};

const refusal = (status: number, code: number, message: string): ProxyRefusal => ({
  status,
  headers: {},
  body: { error: { code, message } },
});

/** R24: a league other than the configured one, answered before any grant. */
export const otherLeague = (configured: string | null): ProxyRefusal =>
  refusal(
    400,
    2,
    configured === null ? 'no league is configured' : `this overlay prices ${configured} only`,
  );

/** S22 R11: no `trade.poe1League` set, answered before any grant (`otherLeague`'s unset text is trade2's). */
export const noPoe1League = (): ProxyRefusal => refusal(400, 2, 'no PoE1 league configured');

/** A body over the cap (R24). */
export const bodyTooLarge = (): ProxyRefusal => refusal(413, 2, 'request body too large');

/** A fetch naming more ids than the route takes: refused before any grant. */
export const tooManyIds = (max: number): ProxyRefusal =>
  refusal(400, 2, `at most ${String(max)} ids per fetch`);

/** An input the route's schema refused (TS-MOD-26 bounds): R24's invalid-input row, refused before any grant. */
export const inputRefused = (message: string): ProxyRefusal => refusal(400, 2, message);

/** No trade module registered: the client facade is absent. */
export const tradeOff = (): ProxyRefusal => refusal(503, 1, 'trade module off');

/** A trade data name the client does not hold. */
export const unknownData = (name: string): ProxyRefusal =>
  refusal(404, 1, `unknown trade data ${name}`);

// No retryAfter = no header: EE2 skips absent rate-limit headers, so none is invented.
const retryAfter = (ms: number | null): Readonly<Record<string, string>> =>
  ms === null ? {} : { 'retry-after': String(Math.ceil(ms / 1000)) };

/** Maps one client error by R24's table. */
export const errorAnswer = (error: ClientError): ProxyRefusal => {
  if (error.kind === 'trade-error') {
    return refusal(error.status, error.code ?? 1, error.message);
  }
  if (error.kind === 'transport') {
    return error.cause === 'one-sender'
      ? refusal(503, 1, ONE_SENDER_MESSAGE)
      : refusal(502, 1, error.cause);
  }
  switch (error.reason) {
    case 'budget':
      return { ...refusal(429, 3, error.detail), headers: retryAfter(error.retryAfterMs) };
    case 'not-securable':
      return refusal(400, 2, NOT_SECURABLE_MESSAGE);
    case 'invalid-input':
      return refusal(400, 2, error.detail);
    case 'no-session':
      return refusal(401, 6, 'trade session refused');
    case 'stopped':
      return refusal(503, 1, 'service stopping');
    case 'archive-down':
      return refusal(503, 1, error.detail);
  }
};
