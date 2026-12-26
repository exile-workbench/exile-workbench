// The ladder's steps (S21 R27): the toggle's text and one row per step. Pure: no Vue.
import type { PriceStep, Spend } from '@exile-workbench/contracts';
import { countText } from './units.ts';

export type StepRow = {
  readonly n: string;
  /** The step's kind, a currency sweep's with the currency it asked for. */
  readonly kind: string;
  /** `−<dropped>` when the step dropped mods, else null. */
  readonly dropped: string | null;
  /** `<total> listed` when the step searched, else null. */
  readonly total: string | null;
  readonly verdict: string | null;
};

/** `<n> search step` or `<n> search steps`. */
export const stepsToggleText = (steps: readonly PriceStep[]): string =>
  countText(steps.length, 'search step');

export const stepRowsOf = (steps: readonly PriceStep[]): readonly StepRow[] =>
  steps.map((step, index) => ({
    n: String(index + 1),
    kind: step.currency === undefined ? step.kind : `${step.kind} ${step.currency}`,
    dropped:
      step.dropped === null || step.dropped.length === 0 ? null : `−${step.dropped.join(', ')}`,
    total: step.total === null ? null : `${String(step.total)} listed`,
    verdict: step.verdict,
  }));

/** What the check paid, drawn with the opened steps only. */
export const spendText = ({ searches, fetches }: Spend): string =>
  `used ${String(searches)} ${searches === 1 ? 'search' : 'searches'} and ${countText(fetches, 'item read')}`;
