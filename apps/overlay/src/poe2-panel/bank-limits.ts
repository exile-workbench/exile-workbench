// The bank's live limits for EE2's Rate limiting popup (ee2/0009): our price searches go through the daemon's
// bank, so the popup shows the bank's search and fetch windows and its next slot, read from main's GET /ew/status, which
// alone holds the token (S6 R27). Read once a second only while the popup is shown. The reads and the view moved to the
// price panel's limits (S21 R29); the popup's two helpers and its main-origin binding stay here, 0009 unchanged.
import {
  useBankLimits as useLimits,
  type BankLimitsView,
} from '@exile-workbench/price-panel/limits';
import type { Ref } from 'vue';
import { mainOriginFetch } from './poe2-adapter.ts';

/**
 * The popup is on screen: its saved flag on and the price window wanting show. EE2 keeps the window mounted while
 * hidden, so the flag alone would read the bank forever.
 */
export const bankPopupShown = (widget: {
  readonly showRateLimitState: boolean;
  readonly wmWants: string;
}): boolean => widget.showRateLimitState && widget.wmWants === 'show';

/** EE2's own queued trade calls (its Search click), the line that explains a red button the bank does not. */
export const ee2QueueLine = (rules: readonly { readonly queue: number }[]): string | null => {
  const queued = rules.reduce((sum, rule) => sum + rule.queue, 0);
  return queued > 0 ? `EE2 queue: ${String(queued)}` : null;
};

/** 0009's call: the package's reads on main's own origin. */
export const useBankLimits = (shown: () => boolean): Readonly<Ref<BankLimitsView | null>> =>
  useLimits(shown, { fetch: mainOriginFetch });
