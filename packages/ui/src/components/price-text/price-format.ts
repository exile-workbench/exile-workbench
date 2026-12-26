// formatAmount (S14 R34): at most 2 decimals with trailing zeros dropped, an integer from 100 up.
export const formatAmount = (amount: number): string =>
  Math.abs(amount) >= 100 ? String(Math.round(amount)) : String(Number(amount.toFixed(2)));
