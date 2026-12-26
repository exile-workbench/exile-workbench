// The own-accounts part of the 48 h price cache key (S12a R29): a changed `trade.ownAccounts` never serves an old answer.
import { createHash } from 'node:crypto';

const ordinal = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

/** Lower-hex sha256 of the distinct non-empty names, sorted by ordinal `<`, as JSON. */
export const ownAccountsKey = (names: readonly string[]): string =>
  createHash('sha256')
    .update(JSON.stringify([...new Set(names.filter((name) => name !== ''))].sort(ordinal)))
    .digest('hex');
