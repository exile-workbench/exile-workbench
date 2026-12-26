// Budget panels (S15a R19, R20): background searches, saved state, families, windows and incidents from /status.budget and its read time. Pure: no Vue, no clock.
import type {
  BankFamilyStatus,
  BankIdentitiesAnswer,
  BankStatus,
} from '@exile-workbench/contracts';
import { fmtAgo, fmtDateTime, fmtIn, hasTime } from '../../shell/time.ts';
import { countText, MISSING } from '../shared/text.ts';

/** A kit Badge variant. */
type Tone = 'pos' | 'muted' | 'warn' | 'danger';
type Chip = { readonly text: string; readonly variant: Tone };
export type MeterTone = 'warn' | 'danger' | null;

/** How the site stopped a request: `429` is its "too many requests". */
export const INCIDENT_TEXT = {
  '429': 'refused by the site',
  restricted: 'restricted by the site',
} as const satisfies Record<BankStatus['incidents'][number]['kind'], string>;

/** `<sec> s` under a minute, `<h> h` for a whole hour, else whole minutes, the missing mark for a non-finite number. */
export const fmtWindow = (sec: number): string => {
  if (!Number.isFinite(sec)) {
    return MISSING;
  }
  if (sec < 60) {
    return `${String(sec)} s`;
  }
  return sec % 3600 === 0 ? `${String(sec / 3600)} h` : `${String(Math.round(sec / 60))} min`;
};

/** `danger` when full or no room at all, `warn` from 80 %, else none. */
export const meterTone = (used: number, max: number): MeterTone => {
  if (max <= 0 || used >= max) {
    return 'danger';
  }
  return used / max >= 0.8 ? 'warn' : null;
};

/** The used share as a whole percent clamped to 0..100, full when there is no room. */
const pctOf = (used: number, max: number): number =>
  max <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((used / max) * 100)));

/** S2 R34: `, 1 reserved` while slots are kept for shop-watch, so 7 / 8 that refuses the market says why. */
export const reservedOf = (bg: BankStatus['backgroundSearches']): string =>
  bg.reserved > 0 ? `, ${countText(bg.reserved)} reserved` : '';

const byCountThenOrigin = (a: readonly [string, number], b: readonly [string, number]): number => {
  if (a[1] !== b[1]) {
    return b[1] - a[1];
  }
  if (a[0] === b[0]) {
    return 0;
  }
  return a[0] < b[0] ? -1 : 1;
};

/** `<origin> <n>` per origin, count descending then origin ascending. */
export const spendParts = (spend: Readonly<Record<string, number>>): readonly string[] =>
  Object.entries(spend)
    .toSorted(byCountThenOrigin)
    .map(([origin, n]) => `${origin} ${countText(n)}`);

type FamilyRow = {
  readonly family: string;
  readonly queued: string;
  readonly gated: string;
  readonly nextSlot: string;
  readonly tooMany: string;
  readonly foreign: string;
  /** One text per origin, none when nothing was spent. */
  readonly spend: readonly string[];
};

// S48 R23: a plugin family's row is keyed by a pattern, so an entry's value reads as possibly absent.
const familiesOf = (budget: BankStatus): readonly (readonly [string, BankFamilyStatus])[] =>
  Object.entries(budget.families).flatMap(([name, f]) =>
    f === undefined ? [] : [[name, f] as const],
  );

/** One row per family in wire order. */
const familyRows = (budget: BankStatus, readAt: number): readonly FamilyRow[] =>
  familiesOf(budget).map(([name, f]) => ({
    family: name,
    queued: countText(f.queued),
    gated: f.gatedMs > 0 ? fmtIn(readAt + f.gatedMs, readAt) : MISSING,
    nextSlot: f.nextSlotMs > 0 ? fmtIn(readAt + f.nextSlotMs, readAt) : 'free',
    tooMany: countText(f.tooManyRequests),
    foreign: countText(f.foreignSpend),
    spend: spendParts(f.spend),
  }));

type WindowRow = {
  readonly family: string;
  readonly rule: string;
  readonly window: string;
  readonly usedMax: string;
  readonly backgroundMax: string;
  readonly left: string;
  readonly pct: number;
  readonly tone: MeterTone;
};

/** One row per window of each family, both in wire order. */
const windowRows = (budget: BankStatus): readonly WindowRow[] =>
  familiesOf(budget).flatMap(([name, f]) =>
    f.windows.map((w) => ({
      family: name,
      rule: w.rule,
      window: fmtWindow(w.periodSec),
      usedMax: `${countText(w.used)} / ${countText(w.max)}`,
      backgroundMax: countText(w.backgroundMax),
      left: countText(Math.max(0, w.max - w.used)),
      pct: pctOf(w.used, w.max),
      tone: meterTone(w.used, w.max),
    })),
  );

type IncidentRow = {
  readonly at: string;
  readonly kind: Chip;
  readonly family: string;
  readonly origin: string;
  readonly gate: string;
  readonly strikes: string;
  readonly traceId: string;
};

type Pane<R> =
  | { readonly kind: 'rows'; readonly rows: readonly R[] }
  | { readonly kind: 'empty'; readonly text: string };

/** The incidents newest first as on the wire. */
const incidentRows = (budget: BankStatus): Pane<IncidentRow> =>
  budget.incidents.length === 0
    ? { kind: 'empty', text: 'no incidents in 24 h' }
    : {
        kind: 'rows',
        rows: budget.incidents.map((i) => ({
          at: fmtDateTime(i.tsMs),
          kind: { text: INCIDENT_TEXT[i.kind], variant: 'danger' },
          family: i.family,
          origin: i.origin,
          gate: `${countText(i.gateSec)} s`,
          strikes: countText(i.strikes),
          traceId: i.traceId,
        })),
      };

type StopRow = {
  readonly family: string;
  /** The closed origin (R35), or the paused track (R36). */
  readonly scope: string;
  readonly state: Chip;
  readonly opens: string;
};

/** S2 R35, R36: every closed origin, then every paused track, as the bank answered them. */
const stopRows = (budget: BankStatus, readAt: number): Pane<StopRow> => {
  const refused = (budget.stops?.refused ?? []).map((s) => ({
    family: s.family,
    scope: s.origin,
    state: { text: 'session refused', variant: 'danger' } as const,
    opens: 'after a session save',
  }));
  const paused = (budget.stops?.paused ?? []).map((s) => ({
    family: s.family,
    scope: s.priority,
    state: { text: 'paused', variant: 'warn' } as const,
    opens: fmtIn(readAt + s.leftMs, readAt),
  }));
  const rows = [...refused, ...paused];
  return rows.length === 0 ? { kind: 'empty', text: 'nothing stopped' } : { kind: 'rows', rows };
};

export type IdentityRow = {
  readonly id: string;
  readonly background: string;
  readonly gated: string;
};

/** S31 R10: every identity but the first, the default one the panels show. */
export const identityRows = (answer: BankIdentitiesAnswer): readonly IdentityRow[] =>
  answer.identities.slice(1).map(({ id, bank }) => {
    const gated = familiesOf(bank).flatMap(([name, f]) => (f.gatedMs > 0 ? [name] : []));
    const bg = bank.backgroundSearches;
    return {
      id,
      background: `${String(bg.used)} / ${String(bg.max)}${reservedOf(bg)}`,
      gated: gated.length === 0 ? MISSING : gated.join(', '),
    };
  });

const saveHealth = (p: BankStatus['persisted'], readAt: number): Chip => ({
  text: hasTime(p.lastStoredMs) ? fmtAgo(p.lastStoredMs, readAt) : 'never',
  variant: p.consecutiveFailures > 0 ? 'warn' : 'muted',
});

export type BudgetPanels =
  | { readonly kind: 'empty'; readonly text: string }
  | {
      readonly kind: 'panels';
      readonly background: {
        readonly used: string;
        readonly pct: number;
        readonly tone: MeterTone;
        readonly reset: string;
      };
      readonly state: { readonly identity: string; readonly save: Chip };
      readonly families: readonly FamilyRow[];
      readonly windows: readonly WindowRow[];
      readonly incidents: Pane<IncidentRow>;
      readonly stops: Pane<StopRow>;
    };

/** Every Budget panel, or the absent sentence in place of all of them. */
export const budgetPanels = (budget: BankStatus | null, readAt: number): BudgetPanels => {
  if (budget === null) {
    return { kind: 'empty', text: 'no bank in this answer' };
  }
  const bg = budget.backgroundSearches;
  return {
    kind: 'panels',
    background: {
      used: `${String(bg.used)} / ${String(bg.max)} per ${fmtWindow(bg.periodSec)}${reservedOf(bg)}`,
      pct: pctOf(bg.used, bg.max),
      tone: meterTone(bg.used, bg.max),
      reset: bg.resetMs > 0 ? `resets ${fmtIn(readAt + bg.resetMs, readAt)}` : 'open',
    },
    state: { identity: budget.identity, save: saveHealth(budget.persisted, readAt) },
    families: familyRows(budget, readAt),
    windows: windowRows(budget),
    incidents: incidentRows(budget),
    stops: stopRows(budget, readAt),
  };
};
