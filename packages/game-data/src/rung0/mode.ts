// The mode of the rung-0 search (S6 R16, S19 R5): the five exact paths, the waystone's fallback, the no-trade-id refusal: chooseMode.
import type { Result } from '@exile-workbench/contracts';
import type { ItemRefusal } from './refusals.ts';

// EE2's ItemCategory values of a waystone and a precursor tablet.
const MAP = 'Map';
const TABLET = 'TowerAugment';
const SEARCHED_RARITIES = ['Magic', 'Rare', 'Unique'] as const;

/** What the mode reads of the parsed item and of the ladder's rung-0 selection over its preset. */
type ModeFacts = {
  /** EE2's ItemRarity. */
  readonly rarity: string | undefined;
  /** EE2's ItemCategory. */
  readonly category: string | undefined;
  readonly isUnidentified: boolean;
  /** `info.refName`; empty when EE2 resolved no type. */
  readonly refName: string;
  /** `info.unique` is set: the item resolved to a unique record. */
  readonly isUnique: boolean;
  /** The rung-0 selection kept no stat (the old `LadderRefuses`). */
  readonly ladderKeptNone: boolean;
  /** The text of every shown stat row with no trade2 id. */
  readonly noTradeId: readonly string[];
  /** The waystone property rows its exact search sends as minimums. */
  readonly waystoneRows: number;
};

/** The search the item takes; `path` names which exact path, or the ladder. */
export type ModeChoice = {
  readonly mode: 'exact' | 'ladder';
  readonly path:
    'unidentified-unique' | 'unique-by-name' | 'waystone' | 'base' | 'unidentified' | 'ladder';
  readonly fallbackWithoutStats: boolean;
};

/** The old `suggestMode` over a parsed item (Poe2Rung0Pipeline.ModeOf); null is its `none`. */
const suggestModeOf = (f: ModeFacts): 'exact' | 'ladder' | null => {
  const typed = f.refName !== '';
  if (f.rarity === 'Normal') {
    if (f.category === MAP || f.category === TABLET) {
      return 'ladder';
    }
    return typed ? 'exact' : null;
  }
  if (!SEARCHED_RARITIES.some((r) => r === f.rarity)) {
    return null;
  }
  if (f.isUnidentified) {
    return typed ? 'exact' : null;
  }
  return 'ladder';
};

const exact = (path: ModeChoice['path']): ModeChoice => ({
  mode: 'exact',
  path,
  fallbackWithoutStats: false,
});

/**
 * The exact paths in the old order: a normal base, an unidentified unique its base resolved, a
 * waystone (fallbackWithoutStats with a property row), an identified unique whose ladder keeps no stat
 * while every shown row has a trade2 id; any other exact is an unidentified rare or magic item (S19 R5). The ladder refuses a
 * shown row with no trade2 id.
 */
export const chooseMode = (f: ModeFacts): Result<ModeChoice, ItemRefusal> => {
  const suggested = suggestModeOf(f);
  if (suggested === null) {
    // The kind refusals before the mode leave no item that reaches `none`.
    throw new Error(`mode: no search for a ${f.rarity ?? 'rarity-less'} ${f.category ?? 'item'}`);
  }
  if (suggested === 'exact' && f.rarity === 'Normal') {
    return { ok: true, value: exact('base') };
  }
  if (suggested === 'exact' && f.isUnique) {
    return { ok: true, value: exact('unidentified-unique') };
  }
  if (f.category === MAP) {
    return { ok: true, value: { ...exact('waystone'), fallbackWithoutStats: f.waystoneRows > 0 } };
  }
  if (suggested === 'exact') {
    return { ok: true, value: exact('unidentified') };
  }
  if (f.noTradeId.length > 0) {
    return {
      ok: false,
      error: { reason: 'no-trade-id', error: `no trade2 id for: ${f.noTradeId.join('; ')}` },
    };
  }
  if (f.ladderKeptNone && f.rarity === 'Unique' && f.isUnique && !f.isUnidentified) {
    return { ok: true, value: exact('unique-by-name') };
  }
  return { ok: true, value: { mode: 'ladder', path: 'ladder', fallbackWithoutStats: false } };
};
