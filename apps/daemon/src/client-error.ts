// What a background tick keeps of a trade client error (S29): a short text of its kind, reason and status, never GGG's
// message, the body or the path (they can name the account), and whether the tick yields instead of failing.
import type { ClientError } from '@exile-workbench/trade';

export const clientErrorText = (error: ClientError): string => {
  switch (error.kind) {
    case 'refused':
      return `refused ${error.reason}`;
    case 'trade-error':
      return `trade-error ${String(error.status)} ${error.class}`;
    case 'transport':
      return `transport ${error.cause}`;
  }
};

/**
 * Nothing was sent, or GGG's own rate limit answered (S12a R3): the bank's `background-*` grant refusals arrive as
 * Refused budget, a plugin's transport that is not ready as `one-sender`.
 */
export const clientErrorYields = (error: ClientError): boolean => {
  switch (error.kind) {
    case 'refused':
      return ['budget', 'stopped', 'archive-down'].includes(error.reason);
    case 'trade-error':
      return error.class === 'rate-limited';
    case 'transport':
      return error.cause === 'one-sender';
  }
};
