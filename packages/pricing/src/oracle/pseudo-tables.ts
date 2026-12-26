// S13 R39: the plain tables the PoE2 pseudo reader folds over. Their own file, so `RunContext` names them with no cycle.

export type Element = 'fire' | 'cold' | 'lightning';

/** EE2's `PseudoRule` (`pseudo/index.ts:66-77`) less what only shapes the item's own filters. */
export type PseudoRuleData = {
  readonly pseudo: string;
  readonly group: string | null;
  readonly stats: readonly {
    readonly ref: string;
    readonly multiplier: number;
    readonly required: boolean;
  }[];
};

/** One member of a ref's stat line that carries that ref: its non-pseudo trade ids (stripped) and wordings. */
export type PseudoStatLine = {
  readonly ref: string;
  readonly tradeIds: readonly string[];
  readonly matchers: readonly { readonly text: string; readonly negate: boolean }[];
  readonly inverted: boolean;
};

export type PseudoTables = {
  readonly rules: readonly PseudoRuleData[];
  /** Any ref, a rule's feeder or a run's own stat; `[]` when unknown. */
  readonly statByRef: (ref: string) => readonly PseudoStatLine[];
  /** The elements of each resistance feeder ref (EE2's `RESISTANCES_INFO`), which `to_all_res` reads. */
  readonly elements: ReadonlyMap<string, readonly Element[]>;
};
