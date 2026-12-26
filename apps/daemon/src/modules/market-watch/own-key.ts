// The own-accounts part of the price cache key (S12a R29), the price module's `ownAccountsKey` byte for byte: a module
// imports no other module's code (`module-imports-module-types-only`), so market-watch rows carry the same key by
// the same rule. own-key.test.ts pins a known key so the two cannot drift silently.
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
    .update(JSON.stringify([...new Set(names.filter((name) => name !== ''))].toSorted(ordinal)))
    .digest('hex');
