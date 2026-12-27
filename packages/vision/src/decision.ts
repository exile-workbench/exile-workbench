// What the rule says of one screen: an item under the cursor, a reward list or "not sure" with its reason; names only, the prices are the module's.
import type { VisionNotSureReason } from '@exile-workbench/contracts/vision';
import type { NameEntry, NameMatch } from './name-index.ts';
import type { ScreenLine } from './screen-lines.ts';

/** The reasons the rule itself gives; the program's and the module's are not its business. */
type RuleReason = Extract<
  VisionNotSureReason,
  | 'no-card'
  | 'two-cards'
  | 'name-hidden'
  | 'name-cut'
  | 'base-differs'
  | 'rare-or-magic'
  | 'not-known'
  | 'no-list'
>;

export type NotSure = {
  readonly kind: 'not-sure';
  readonly reason: RuleReason;
  /** The text in the name's place, null when there is none. */
  readonly read: string | null;
};

export type ItemDecision = {
  readonly kind: 'item';
  readonly entry: NameEntry;
  readonly score: number;
  readonly read: string;
  /** The unique's base as the data names it, null for anything but a unique. */
  readonly base: string | null;
};

/** One row in reading order; `match` null = `?`: its name is not certain. With a name `count` null = nobody could read it. */
export type ListRow = {
  readonly line: ScreenLine;
  readonly count: number | null;
  readonly level: number | null;
  readonly match: NameMatch | null;
  /** The game's own text names no single item: `Unique Ring`, `5x Random Currency`. */
  readonly noItem: boolean;
};

export type ListDecision = {
  readonly kind: 'list';
  readonly rows: readonly ListRow[];
  /** False when a place between the rows was not read, or the panel is full and may be scrolled. */
  readonly isWhole: boolean;
  /** How many rows the panel shows that nobody read: they are not in `rows`. */
  readonly missing: number;
};

export const notSure = (reason: RuleReason, read: string | null = null): NotSure => ({
  kind: 'not-sure',
  reason,
  read,
});
