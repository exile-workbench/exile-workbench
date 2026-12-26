// The fitness checks' one sort: by UTF-16 code unit, the same order on every machine, unlike a locale compare.
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
