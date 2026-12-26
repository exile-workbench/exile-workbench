// S19 R15: refused price checks grouped by reason and the copy's Item Class and Rarity lines, newest group first.

/** A refused `price_checks` row, declared here by shape: the tool imports no store internals. */
export type RefusedCheck = {
  readonly id: number;
  readonly ts: number;
  readonly refusal: string | null;
  readonly itemText: string;
};

/** One printed line: a (reason, kind) group, its row count and its newest row's `ts`. */
export type GroupLine = {
  readonly reason: string;
  readonly kind: string;
  readonly count: number;
  readonly newestTs: number;
};

/** The reason of a row whose `refusal` is null. */
export const NO_REASON = '(no reason)';

const UNKNOWN = '?';
const ITEM_CLASS = 'Item Class:';
const RARITY = 'Rarity:';

const lineValue = (lines: readonly string[], prefix: string): string | undefined =>
  lines
    .find((l) => l.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();

const kindOf = (itemText: string): string => {
  const lines = itemText.split(/\r?\n/);
  const itemClass = lineValue(lines, ITEM_CLASS);
  const rarity = lineValue(lines, RARITY);
  if (itemClass === undefined && rarity === undefined) {
    return UNKNOWN;
  }
  return `${itemClass ?? UNKNOWN} / ${rarity ?? UNKNOWN}`;
};

// Ordinal, never localeCompare: the order must not move with the machine's locale.
const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const byNewestThenName = (a: GroupLine, b: GroupLine): number => {
  if (a.newestTs !== b.newestTs) {
    return b.newestTs - a.newestTs;
  }
  const byReason = ordinal(a.reason, b.reason);
  return byReason === 0 ? ordinal(a.kind, b.kind) : byReason;
};

export const groupRefused = (rows: readonly RefusedCheck[]): GroupLine[] => {
  const groups = new Map<string, Map<string, GroupLine>>();
  for (const row of rows) {
    const reason = row.refusal ?? NO_REASON;
    const kind = kindOf(row.itemText);
    const byKind = groups.get(reason) ?? new Map<string, GroupLine>();
    const prev = byKind.get(kind);
    byKind.set(kind, {
      reason,
      kind,
      count: (prev?.count ?? 0) + 1,
      newestTs: Math.max(prev?.newestTs ?? row.ts, row.ts),
    });
    groups.set(reason, byKind);
  }
  return [...groups.values()].flatMap((byKind) => [...byKind.values()]).sort(byNewestThenName);
};

export const formatLine = (line: GroupLine): string =>
  `${String(line.count)}  ${line.reason}  [${line.kind}]`;
