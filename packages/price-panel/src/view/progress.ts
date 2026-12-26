// The progress row (S21 R28): `step n of of` (the limit strip counts searches, never this) and the trade-limit countdown on the renderer's own clock (D-S21-9).
// Pure: the component ticks it.
import type { PriceProgress } from '@exile-workbench/contracts';

const SECOND_MS = 1000;

export type ProgressLine = {
  readonly search: string | null;
  readonly wait: string | null;
};

/** The countdown's text: whole seconds rounded up while time is left, no number once it ran out. */
const waitText = (remaining: number): string =>
  remaining > 0
    ? `waiting for trade limit ${String(Math.ceil(remaining / SECOND_MS))} s`
    : 'waiting for trade limit';

/** `receivedAt` and `nowMs` are the renderer's clock: when the event arrived, and now. */
export const progressLineOf = (
  progress: PriceProgress,
  receivedAt: number,
  nowMs: number,
): ProgressLine => {
  const { search, wait } = progress;
  return {
    search: search === null ? null : `step ${String(search.n)} of ${String(search.of)}`,
    wait: wait === null ? null : waitText(wait.ms - (nowMs - receivedAt)),
  };
};
