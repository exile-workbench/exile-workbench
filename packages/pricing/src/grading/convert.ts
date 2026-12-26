// Conversion to chaos through a check's own rates (S18 R23), a port of the old audit's poe2Chaos.

export type CheckRates = { readonly divine: number; readonly exalted: number };

/** `exalted` null: a PoE1 check whose pass held no exalted rate (S30 R9). An old check always holds both (CheckRates). */
export type GradedRates = { readonly divine: number; readonly exalted: number | null };

/** chaos as is, divine and exalted times their rate, anything else (or an absent, non-positive or non-finite amount or rate) null. */
export const toChaos = (
  amount: number | null,
  currency: string | null,
  rates: GradedRates,
): number | null => {
  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  const rate: Record<string, number | null> = { chaos: 1, ...rates };
  const per = rate[(currency ?? '').toLowerCase()] ?? null;
  return per !== null && Number.isFinite(per) && per > 0 ? amount * per : null;
};
