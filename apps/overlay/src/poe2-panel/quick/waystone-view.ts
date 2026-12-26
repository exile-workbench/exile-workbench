// What the quick widget's waystone card shows (S20 R32), out of the daemon's answer: the order, the marks, the numbers and the sentences. Pure: no Vue. Exports viewOf, buildOf, isFollowed, DEADLY_FROM.
import { MINUS, numberText } from '@exile-workbench/contracts/number-text';
import type { WaystoneDanger, WaystoneModifier } from '@exile-workbench/contracts/pob';
import { fmtAgo } from '@exile-workbench/contracts/time-text';

/** In percent of the hits survived. The stash search of his deadly modifiers begins there too (S6 R53). */
export const DEADLY_FROM = 25;
const PAINFUL_FROM = 10;
const OLD_AFTER_MS = 86_400_000;
/** The answer's figures have one decimal: less than half of the last one is none. */
const NONE_BELOW = 0.05;

type Measured = Extract<WaystoneModifier, { kind: 'measured' }>;
type Ok = Extract<WaystoneDanger, { status: 'ok' }>;

export type Figures = {
  readonly mark: 'deadly' | 'painful' | null;
  readonly hits: string;
  readonly damage: string;
  readonly recovery: string;
  /** Which of them are a loss of that much or more. */
  readonly atLeast: Readonly<Record<'hits' | 'damage' | 'recovery', boolean>>;
};

export type WaystoneView = {
  readonly build: {
    readonly name: string;
    readonly level: string;
    readonly age: string;
    /** It is not the character as he plays it now. */
    readonly isOld: boolean;
  } | null;
  /** The map as one state, null when nothing of it has a number. */
  readonly whole: { readonly figures: Figures; readonly leftOut: string | null } | null;
  /** `figures` null = not measured. */
  readonly rows: readonly { readonly line: string; readonly figures: Figures | null }[];
  readonly counts: readonly string[];
  /** The one sentence, null when the rows say it all. */
  readonly note: string | null;
};

/** A loss with a minus, a gain with a plus. Cut, never rounded up: 24.9 % is no 25 %, where a mark starts. */
const shareText = (lostPct: number): string => {
  const size = Math.abs(lostPct);
  if (size < NONE_BELOW) {
    return '';
  }
  const text = size < 1 ? numberText(size, 1) : numberText(Math.trunc(size), 0);
  return `${lostPct > 0 ? MINUS : '+'}${text}%`;
};

const markOf = (hitsLostPct: number): Figures['mark'] => {
  if (hitsLostPct >= DEADLY_FROM) {
    return 'deadly';
  }
  return hitsLostPct >= PAINFUL_FROM ? 'painful' : null;
};

const figuresOf = ({ hitsLostPct, damageLostPct, recoveryLostPct, atLeast }: Measured): Figures => {
  const hits = shareText(hitsLostPct);
  const damage = shareText(damageLostPct);
  const recovery = shareText(recoveryLostPct);
  // Of a loss alone: a gain and an empty figure have no lower bound to tell.
  const isBound = (text: string): boolean => atLeast === true && text.startsWith(MINUS);
  return {
    ...{ mark: markOf(hitsLostPct), hits, damage, recovery },
    atLeast: { hits: isBound(hits), damage: isBound(damage), recovery: isBound(recovery) },
  };
};

const worstFirst = (a: Measured, b: Measured): number => {
  const byHits = Math.max(b.hitsLostPct, 0) - Math.max(a.hitsLostPct, 0);
  const byDamage = b.damageLostPct - a.damageLostPct;
  return [byHits, byDamage].find((by) => by !== 0) ?? b.recoveryLostPct - a.recoveryLostPct;
};

/** The advanced copy's roll ranges and marks say nothing of the danger. A modifier of two lines keeps both. */
const plainLine = (line: string): string =>
  line
    .replaceAll(/(?<=\d)\([-\d.]+\)/gu, '')
    .replaceAll(/ — .*$/gmu, '')
    .replaceAll(/ \([a-z]+\)$/gmu, '');

/** What stands between the build and the character he plays, null when the figures follow by themselves. */
const REFRESH_WORDS = {
  running: null,
  another: 'the character you play is being measured',
  'login-ended': 'PoB2 login ended',
  'login-unread': 'PoB2 login not readable',
  'press-import': 'press Import in PoB2',
  'older-pob': 'by an older Path of Building',
} as const satisfies Readonly<Record<NonNullable<Ok['build']['refresh']>, string | null>>;

/** Whether another ask soon is answered on newer figures. */
export const isFollowed = ({ refresh }: Ok['build']): boolean =>
  refresh === 'running' || refresh === 'another';

const WHOLE_PENALTY = -60;

/** The build as a reader is told of it. */
export const buildOf = (
  { name, level, importedAt, refresh, penaltyEstimate }: Ok['build'],
  nowMs: number,
): NonNullable<WaystoneView['build']> => {
  const atMs = Date.parse(importedAt);
  const why = refresh === undefined ? null : REFRESH_WORDS[refresh];
  const isStuck = why !== null && refresh !== 'another';
  const isOld = isStuck || nowMs - atMs > OLD_AFTER_MS;
  const facts = [
    `imported ${fmtAgo(atMs, nowMs)}`,
    ...(why === null ? [] : [why]),
    // Whoever opens a map has the whole penalty: an estimate of that says nothing.
    ...(penaltyEstimate === undefined || penaltyEstimate === WHOLE_PENALTY
      ? []
      : [`resistance penalty ${String(penaltyEstimate)}% is an estimate`]),
  ];
  return {
    name,
    level: `level ${String(level)}`,
    age: [...(isOld ? ['old build'] : []), ...facts].join(', '),
    isOld: isOld || why !== null,
  };
};

const leftOutText = (unmeasured: number): string =>
  `${String(unmeasured)} not measured ${unmeasured === 1 ? 'is' : 'are'} left out`;

const wholeOf = ({ unmeasured, ...whole }: Ok['whole']) => {
  const figures = figuresOf({ kind: 'measured', line: '', recoveryLostPct: 0, ...whole });
  const { hits, damage } = figures;
  return {
    figures: { ...figures, hits: hits === '' ? '0%' : hits, damage: damage === '' ? '0%' : damage },
    leftOut: unmeasured === 0 ? null : leftOutText(unmeasured),
  };
};

const noteOf = (all: number, measured: number, unmeasured: number): string | null => {
  if (all === 0) {
    return 'This waystone has no modifiers.';
  }
  if (measured > 0) {
    return null;
  }
  return unmeasured > 0
    ? 'No danger here has a number yet.'
    : 'Nothing on this waystone hurts the build.';
};

const okView = ({ build, modifiers, whole }: Ok, nowMs: number): WaystoneView => {
  const measured = modifiers.filter((one) => one.kind === 'measured').toSorted(worstFirst);
  const unmeasured = modifiers.filter(({ kind }) => kind === 'not-measured');
  const countOf = (kind: WaystoneModifier['kind'], word: string): readonly string[] => {
    const count = modifiers.filter((one) => one.kind === kind).length;
    return count === 0 ? [] : [`${String(count)} ${word}`];
  };
  return {
    build: buildOf(build, nowMs),
    whole: measured.length === 0 ? null : wholeOf(whole),
    rows: [
      ...measured.map((one) => ({ line: plainLine(one.line), figures: figuresOf(one) })),
      ...unmeasured.map(({ line }) => ({ line: plainLine(line), figures: null })),
    ],
    counts: [...countOf('no-effect', 'without effect'), ...countOf('loot', 'loot only')],
    note: noteOf(modifiers.length, measured.length, unmeasured.length),
  };
};

const sentence = (note: string): WaystoneView => ({
  ...{ build: null, whole: null, rows: [], counts: [] },
  note,
});

export const viewOf = (danger: WaystoneDanger, nowMs: number): WaystoneView => {
  switch (danger.status) {
    case 'ok':
      return okView(danger, nowMs);
    case 'unidentified':
      return sentence('Identify the waystone to see what it does to the build.');
    case 'no-build':
      return sentence('Load your PoE2 character to see what this waystone does to it.');
    case 'failed':
      return sentence(danger.reason);
  }
};
