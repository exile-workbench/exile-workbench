// The heavy-read registry (S9 R17, E19): an explicit map, each entry registered through defineHeavyRead.
import { UNCONSUMED_RUNS } from '../liquidity/unconsumed.ts';
import { CHECK_TEXT, REFUSED_CHECKS } from '../pricing/refusal-reads.ts';
import { countsByFile } from '../rebuild/counts.ts';
import { defineHeavyRead, type HeavyReadRegistry } from './types.ts';

export const HEAVY_READS: HeavyReadRegistry = {
  'rebuild.countsByFile': defineHeavyRead(countsByFile),
  'price.refused-checks': defineHeavyRead(REFUSED_CHECKS),
  'price.check-text': defineHeavyRead(CHECK_TEXT),
  'liquidity.unconsumed': defineHeavyRead(UNCONSUMED_RUNS),
} as const;
