// The stamp judge (S12a R19, R23, R25): when a shop poll may read a listing's absence as gone, ported rule for
// rule from the old pricer's `Store/ShopStamp.cs` (`SS:84-151`). Pure: no clock, store or log.

/** Consecutive complete polls that must agree before the guard re-bases (`SS:69`). */
export const COLLAPSE_REBASE_POLLS = 3;

/** A baseline older than this re-bases and delists instead of stamping (`SS:79`, 6 h). */
export const STALE_BASELINE_MS = 21_600_000;

type Collapse = { readonly total: number; readonly polls: number };

export type JudgeInput = {
  readonly seen: number;
  readonly total: number | null;
  /** The newest earlier poll with `baseline` 1, null when none. */
  readonly baseline: { readonly ts: number; readonly total: number } | null;
  readonly lastObserved: number | null;
  readonly collapse: Collapse | null;
  readonly nowMs: number;
};

export type JudgeDecision = {
  readonly refusal: string | null;
  readonly baseline: boolean;
  readonly collapse: Collapse | null;
  readonly delist: boolean;
};

const refuse = (refusal: string, collapse: Collapse | null): JudgeDecision => ({
  refusal,
  baseline: false,
  collapse,
  delist: false,
});

const rebase = (): JudgeDecision => ({
  refusal: null,
  baseline: true,
  collapse: null,
  delist: true,
});

type Completeness =
  | { readonly kind: 'refused'; readonly decision: JudgeDecision }
  | { readonly kind: 'complete'; readonly total: number };

// An incomplete or unreadable poll carries the collapse count forward untouched.
const completeness = (input: JudgeInput): Completeness => {
  const refused = (text: string): Completeness => ({
    kind: 'refused',
    decision: refuse(text, input.collapse),
  });
  if (input.seen <= 0) {
    return refused('the poll saw no listings');
  }
  const { total } = input;
  if (total === null || !Number.isFinite(total)) {
    return refused('the search reported no total');
  }
  return input.seen < total
    ? refused(`the enumeration is incomplete (${String(input.seen)} of ${String(total)})`)
    : { kind: 'complete', total };
};

// A poll counts when it roughly agrees with the running collapse observation, else the ladder restarts.
const collapseStep = (input: JudgeInput, total: number): JudgeDecision | null => {
  const reference = Math.max(input.baseline?.total ?? 0, input.lastObserved ?? 0);
  if (reference <= 0 || total * 2 >= reference) {
    return null;
  }
  const { collapse } = input;
  const polls = collapse !== null && total * 2 >= collapse.total ? collapse.polls + 1 : 1;
  if (polls >= COLLAPSE_REBASE_POLLS) {
    return rebase();
  }
  return refuse(
    `the shop appears to have collapsed (${String(reference)} -> ${String(total)}) - ${String(polls)} of ${String(COLLAPSE_REBASE_POLLS)} confirming polls`,
    { total, polls },
  );
};

/** R19: the old judge's answer for one poll. */
export const judgeShopPoll = (input: JudgeInput): JudgeDecision => {
  const complete = completeness(input);
  if (complete.kind === 'refused') {
    return complete.decision;
  }
  const { total } = complete;
  const collapsed = collapseStep(input, total);
  if (collapsed !== null) {
    return collapsed;
  }
  // After the collapse block on purpose: a ladder already counting a real clear-out keeps counting.
  const { baseline } = input;
  if (baseline === null) {
    return {
      refusal: 'no previous complete enumeration to compare against',
      baseline: true,
      collapse: null,
      delist: false,
    };
  }
  return input.nowMs - baseline.ts > STALE_BASELINE_MS
    ? rebase()
    : { refusal: null, baseline: true, collapse: null, delist: false };
};

export type Anomaly = 'mass-stamp' | 'collapsed-total' | 'mass-delist';

const collapsedTotal = (total: number | null, lastObserved: number | null): boolean =>
  total !== null && Number.isFinite(total) && lastObserved !== null && total * 2 < lastObserved;

/** R23: the warnings of one poll, a mass stamp first. `stamped` is every row the poll stamped gone. */
export const anomaliesOf = (input: {
  readonly seen: number;
  readonly total: number | null;
  readonly stamped: number;
  readonly lastObserved: number | null;
  readonly delist: boolean;
}): readonly Anomaly[] => {
  const mass = input.stamped > 0 && input.stamped * 5 > input.seen;
  const kinds: Anomaly[] = [];
  if (mass) {
    kinds.push('mass-stamp');
  }
  if (collapsedTotal(input.total, input.lastObserved)) {
    kinds.push('collapsed-total');
  }
  if (mass && input.delist) {
    kinds.push('mass-delist');
  }
  return kinds;
};

/** R25: the evidence of a stamping poll, keys in this order, `prevTs` absent for a chain's first baseline. */
export const evidenceOf = (input: {
  readonly seen: number;
  readonly total: number;
  readonly searched: number;
  readonly resolved: number;
  readonly baseline: {
    readonly pollId: number;
    readonly ts: number;
    readonly total: number;
    readonly prevTs: number | null;
  };
}): string => {
  const { baseline } = input;
  const prev = baseline.prevTs === null ? '' : `,"prevTs":${String(baseline.prevTs)}`;
  return `{"seen":${String(input.seen)},"total":${String(input.total)},"searched":${String(input.searched)},"resolved":${String(input.resolved)},"baseline":{"pollId":${String(baseline.pollId)},"ts":${String(baseline.ts)},"total":${String(baseline.total)}${prev}}}`;
};
