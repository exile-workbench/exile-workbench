// Planted tree for TS-DATA-6: a row reached at depth 2 is named whatever the walk order. C1..C7 wrap X, so X is
// also reached at depth 8, the depth cut. Poisoned walks the deep path first, Swapped the shallow one.
import type { Row } from './generated/db.generated.ts';

type X = { row: Row };
type C7 = { n: X };
type C6 = { n: C7 };
type C5 = { n: C6 };
type C4 = { n: C5 };
type C3 = { n: C4 };
type C2 = { n: C3 };
type C1 = { n: C2 };

export type Poisoned = { deep: C1; shallow: X };
export type Swapped = { shallow: X; deep: C1 };
export type Straight = { shallow: X };
