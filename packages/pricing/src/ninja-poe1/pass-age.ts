// poe1PassAge (S23 R29, ADR-0011): an old PoE1 pass still answers with a warning naming its age; no pass refuses a
// ladder or exact input `no-rates` and answers an exchange input `no-market`.
import type { LeagueId } from '@exile-workbench/contracts';

/** A pass older than this still answers, with the old-market warning (spec timer table). */
const POE1_PASS_OLD_MS = 86_400_000;

const HOUR_MS = 3_600_000;

export type Poe1PassAge =
  | { readonly kind: 'pass'; readonly ageMs: number; readonly warnings: readonly string[] }
  | {
      readonly kind: 'none';
      /** The ladder or exact refusal: no divine rate without a pass. */
      readonly ladder: {
        readonly reason: 'no-rates';
        readonly missing: ['divine'];
        readonly text: string;
      };
      /** The exchange answer's `no-market` reason. */
      readonly exchange: string;
    };

/** The stored pass's age at `nowMs`, or the refusals of a league with no pass yet. */
export const poe1PassAge = (
  passMs: number | null,
  ctx: { readonly nowMs: number; readonly league: LeagueId },
): Poe1PassAge => {
  if (passMs === null) {
    const why = `no poe.ninja pass for ${ctx.league} yet`;
    return {
      kind: 'none',
      ladder: {
        reason: 'no-rates',
        missing: ['divine'],
        text: `no fresh poe1 rates (divine): ${why}`,
      },
      exchange: why,
    };
  }
  const ageMs = Math.max(0, ctx.nowMs - passMs);
  const hours = Math.floor(ageMs / HOUR_MS);
  const warnings =
    ageMs > POE1_PASS_OLD_MS
      ? [
          `Old prices: poe.ninja's prices for ${ctx.league} are ${String(hours)} hours old and may have moved since.`,
        ]
      : [];
  return { kind: 'pass', ageMs, warnings };
};
