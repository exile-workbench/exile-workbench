// poe1NinjaIndexOf (S34 R23): the stored PoE1 dense body as the agent ninja door reads it, by block and name, every line
// passed once through the spike guard over the prior bodies (`old: Stash/StashPricer.cs` NinjaIndex.From, NinjaPriceHistory).
import {
  NinjaPoe1DenseSchema,
  parseJsonText,
  type NinjaPoe1Dense,
} from '@exile-workbench/contracts';

/** One priced line: its block, its variant ('' without one), its chaos and whether the guard replaced that chaos. */
export type Poe1NinjaLine = {
  readonly block: string;
  readonly variant: string;
  readonly chaos: number;
  readonly spiked: boolean;
};

/** The lines of one block and name in document order; none answers an empty list. */
export type Poe1NinjaIndex = {
  readonly lines: (block: string, name: string) => readonly Poe1NinjaLine[];
};

/** How many prior bodies the guard reads: six, so a line absent from one still has three points (`Blobs`). */
const PRIOR_BODIES = 6;
const MIN_POINTS = 3;
/** Strictly over 10x the dearest prior is a spike, not a market. */
const SPIKE_FACTOR = 10;

// No poe.ninja block, name or variant carries a C0 control character, so the parts never run together.
const SEP = '\u0001';
const nameKey = (block: string, name: string): string => `${block}${SEP}${name.toLowerCase()}`;
const lineKey = (block: string, name: string, variant: string): string =>
  `${nameKey(block, name)}${SEP}${variant.toLowerCase()}`;

const denseOf = (body: string): NinjaPoe1Dense | null => {
  const json = parseJsonText(body);
  const parsed = json.ok ? NinjaPoe1DenseSchema.safeParse(json.value) : null;
  return parsed?.success === true ? parsed.data : null;
};

/** One prior body's chaos per line, the first occurrence winning; an unreadable body is no point at all. */
const priorPrices = (body: string): ReadonlyMap<string, number> | null => {
  const dense = denseOf(body);
  if (dense === null) {
    return null;
  }
  const prices = new Map<string, number>();
  for (const block of dense.itemOverviews) {
    for (const line of block.lines) {
      const key = lineKey(block.type, line.name, line.variant ?? '');
      if (!prices.has(key)) {
        prices.set(key, line.chaos);
      }
    }
  }
  return prices;
};

/** The dearest prior when `chaos` is out of proportion with three or more priced points, else null. */
const spikeOf = (
  key: string,
  chaos: number,
  priors: readonly ReadonlyMap<string, number>[],
): number | null => {
  const points = priors.flatMap((prices) => {
    const prior = prices.get(key);
    return prior !== undefined && Number.isFinite(prior) && prior > 0 ? [prior] : [];
  });
  if (points.length < MIN_POINTS) {
    return null;
  }
  const dearest = Math.max(...points);
  return chaos > SPIKE_FACTOR * dearest ? dearest : null;
};

/** The index, or null for a body that does not read; `priorBodies` newest first, the six newest read. */
export const poe1NinjaIndexOf = (
  body: string,
  priorBodies: readonly string[],
): Poe1NinjaIndex | null => {
  const dense = denseOf(body);
  if (dense === null) {
    return null;
  }
  const priors = priorBodies.slice(0, PRIOR_BODIES).flatMap((prior) => {
    const prices = priorPrices(prior);
    return prices === null ? [] : [prices];
  });
  const byName = new Map<string, Poe1NinjaLine[]>();
  for (const block of dense.itemOverviews) {
    for (const line of block.lines) {
      const variant = line.variant ?? '';
      const sane = spikeOf(lineKey(block.type, line.name, variant), line.chaos, priors);
      const key = nameKey(block.type, line.name);
      const lines = byName.get(key) ?? [];
      lines.push({ block: block.type, variant, chaos: sane ?? line.chaos, spiked: sane !== null });
      byName.set(key, lines);
    }
  }
  return { lines: (block, name) => byName.get(nameKey(block, name)) ?? [] };
};
