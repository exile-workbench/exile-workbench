// The pricing rules version: part of the 48 h price cache key, bumped by hand whenever a
// pricing golden file moves, so an answer computed under old rules is never served.
import { createHash } from 'node:crypto';
import type { Game } from '@exile-workbench/contracts';

/** PoE2's, the manifest's: bump with any change to summarise, band or walk semantics. 2: the currency sweep. 3: the price is the second cheapest ask, identical asks set none. 4: a rare jewel is priced by its best subset. */
export const PRICING_RULES_VERSION = 4;

/** PoE1's 2 is the learned liquidity and its oracle, so no older PoE1 row is a hit or one arm with a newer. */
const RULES_VERSIONS: Readonly<Record<Game, number>> = {
  poe1: 2,
  poe2: PRICING_RULES_VERSION,
} as const;

export const rulesVersionOf = (game: Game): number => RULES_VERSIONS[game];

/** sha256 over each file's path, a NUL byte and its bytes, in the listed order, lower hex. */
export const rulesDigest = (
  files: readonly { readonly path: string; readonly bytes: Uint8Array }[],
): string => {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.path, 'utf8');
    hash.update(new Uint8Array([0]));
    hash.update(file.bytes);
  }
  return hash.digest('hex');
};

/** null when the manifest, the constant and the digest agree, else the message naming both sides. */
export const checkRulesVersion = (input: {
  readonly manifest: { readonly version: number; readonly digest: string };
  readonly constant: number;
  readonly digest: string;
}): string | null => {
  if (input.manifest.version !== input.constant) {
    return `rules-version.json holds version ${String(input.manifest.version)}, PRICING_RULES_VERSION is ${String(input.constant)}: make them equal`;
  }
  if (input.manifest.digest !== input.digest) {
    return `the pricing golden files moved (digest ${input.manifest.digest} -> ${input.digest}) with version ${String(input.constant)} unchanged: bump PRICING_RULES_VERSION and write the new digest and version into rules-version.json`;
  }
  return null;
};
