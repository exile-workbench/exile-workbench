// Pairs from candidates (S18 R16-R23, S30 R9): each truth source's rule over the candidate rows the store's SELECTs pick (D-S18P-3); a truth is never one of our answers (R22).
import { z } from 'zod';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { canonicalModVector } from '../market-watch/vanish.ts';
import { toChaos, type CheckRates, type GradedRates } from './convert.ts';
import { armOf, OLD_ARM, type Pair } from './grade.ts';
import { noteAsk, type NoteAsk } from './note.ts';
import type { TruthRule } from './rule.ts';

/** A graded check as the store answers it (`CheckRow`). */
export type GradedCheck = {
  readonly id: number;
  readonly ts: number;
  readonly itemText: string;
  readonly category: string | null;
  readonly rulesV: number | null;
  readonly low: number;
  readonly rateDivine: number;
  /** Null on a PoE1 check with no exalted rate, never on a PoE2 one. */
  readonly rateExalted: number | null;
  readonly modVector: string | null;
};

/** An earlier check's band.low of the same item hash and the rates it was shown under (R18, C-S1). */
type EarlierBand = {
  readonly ts: number;
  readonly low: number;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
};

/** A note candidate: the graded check and the band.low of every earlier check of its item hash. */
type NoteIn = GradedCheck & { readonly earlier: readonly EarlierBand[] };

export type VanishIn = {
  readonly priorCheckId: number;
  readonly modVector: string;
  readonly askChaos: number | null;
  readonly check: GradedCheck | null;
};

/** S30 R9: a PoE1 scan vanish and the check its query id matched. */
export type ScanVanishIn = {
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
  readonly check: GradedCheck | null;
};

export type LedgerIn = {
  readonly priceAmount: number;
  readonly priceCurrency: string;
  readonly exported: boolean;
  readonly matched: boolean;
  readonly check: GradedCheck | null;
};

export type OldIn = {
  readonly id: number;
  readonly ts: number;
  readonly category: string;
  readonly item: string;
  readonly note: string | null;
  readonly low: number | null;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
};

export type HarvestIn = OldIn & {
  readonly askTs: number | null;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
};

export type SourceOut = {
  readonly pairs: readonly Pair[];
  readonly counts: Readonly<Record<string, number>>;
};

const ratesOf = (c: GradedCheck): GradedRates => ({ divine: c.rateDivine, exalted: c.rateExalted });

const oldRates = (c: OldIn): CheckRates | null =>
  c.rateDivine === null || c.rateExalted === null
    ? null
    : { divine: c.rateDivine, exalted: c.rateExalted };

/** The name and base lines after the Rarity line of an item text. */
export const itemName = (text: string): string => {
  const lines = text.split(/\r?\n/);
  const r = lines.findIndex((l) => l.startsWith('Rarity: '));
  const after = r < 0 ? [] : lines.slice(r + 1);
  const end = after.findIndex((l) => l.startsWith('--'));
  return (end < 0 ? after : after.slice(0, end)).join(' ').trim();
};

// Float noise of amount times rate, never a price difference.
const ECHO_EPSILON = 1e-9;

/** R18 (C-S1): the ask through an earlier check's own rates equals that check's band.low, so the note is our answer copied back. PoE1 asks the divine rate only (S30 R9). */
const echoes = (ask: NoteAsk, check: NoteIn, game: Game): boolean =>
  check.earlier.some((band) => {
    const rated = band.rateExalted !== null || game === 'poe1';
    if (band.ts >= check.ts || band.rateDivine === null || !rated) {
      return false;
    }
    const shown = toChaos(ask.amount, ask.currency, {
      divine: band.rateDivine,
      exalted: band.rateExalted,
    });
    return shown !== null && Math.abs(shown - band.low) <= ECHO_EPSILON * band.low;
  });

/** A candidate's verdict: a pair, or the count name it lands in. */
export type Verdict<P = Pair> = { readonly pair: P } | { readonly count: string };

export const counted = (count: string): { readonly count: string } => ({ count });

/** Tallies each row's verdict: the pairs in row order, every count name of `names` present. */
export const collect = <T, P = Pair>(
  rows: readonly T[],
  names: readonly string[],
  verdictOf: (row: T) => Verdict<P>,
): { readonly pairs: readonly P[]; readonly counts: Readonly<Record<string, number>> } => {
  const counts: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));
  const pairs: P[] = [];
  for (const row of rows) {
    const verdict = verdictOf(row);
    if ('pair' in verdict) {
      pairs.push(verdict.pair);
    } else {
      counts[verdict.count] = (counts[verdict.count] ?? 0) + 1;
    }
  }
  return { pairs, counts };
};

const newPair = (check: GradedCheck, source: string, truth: number): Verdict => ({
  pair: {
    arm: armOf(check.rulesV),
    source,
    checkId: check.id,
    category: check.category,
    item: itemName(check.itemText),
    low: check.low,
    truth,
  },
});

const oldPair = (
  check: OldIn,
  truth: number,
  at: { readonly source: string; readonly low: number },
): Verdict => ({
  pair: {
    arm: OLD_ARM,
    source: at.source,
    checkId: check.id,
    category: check.category,
    item: check.item,
    low: at.low,
    truth,
  },
});

const VectorSchema = z.array(
  z.object({ id: z.string().nullable(), text: z.string(), min: z.number().nullable() }),
);

/** The `mod_vector` column text of a check's answer vector, as S12b writes it; null when it does not parse. */
const canonical = (vector: string | null): string | null => {
  const parsed = vector === null ? null : parseJson(vector, VectorSchema, 'ModVector');
  return parsed?.ok === true ? canonicalModVector({ modVector: parsed.value }) : null;
};

const median = (xs: readonly number[]): number => {
  const s = xs.toSorted((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

const VANISH_COUNTS = ['modVectorMismatch', 'unconverted', 'noPrice'] as const;

const SCAN_COUNTS = ['market', 'scan', 'scanUnpaired'] as const;

/** A vanish row's verdict: an ask pooled on its check, or the count name it lands in. */
type Vanished =
  | { readonly check: GradedCheck; readonly ask: number }
  | { readonly check: null; readonly count: string };

const left = (count: string): Vanished => ({ check: null, count });

/** S30 R9: a scan row holds no mod vector, its query id is the match; its ask converts by its check's rates. */
const scanVerdict = (row: ScanVanishIn): Vanished => {
  if (row.check === null) {
    return left('scanUnpaired');
  }
  const ask = toChaos(row.askAmount, row.askCurrency, ratesOf(row.check));
  return ask === null ? left('unconverted') : { check: row.check, ask };
};

const marketVerdict = (row: VanishIn): Vanished => {
  if (row.check === null) {
    return left('noPrice');
  }
  if (row.modVector !== canonical(row.check.modVector)) {
    return left('modVectorMismatch');
  }
  return row.askChaos !== null && row.askChaos > 0
    ? { check: row.check, ask: row.askChaos }
    : left('unconverted');
};

/**
 * R16 (rule v1): per graded check one pair, its truth the median ask of its vanish rows on the same mod vector. S30 R9: with
 * `scans` (PoE1) a check's scan asks join that pool, and the counts name the rows used per table.
 */
export const vanishPairs = (
  rows: readonly VanishIn[],
  scans?: readonly ScanVanishIn[],
): SourceOut => {
  const verdicts = [
    ...rows.map((row) => ({ verdict: marketVerdict(row), table: 'market' })),
    ...(scans ?? []).map((row) => ({ verdict: scanVerdict(row), table: 'scan' })),
  ];
  const names = scans === undefined ? VANISH_COUNTS : [...VANISH_COUNTS, ...SCAN_COUNTS];
  const { counts } = collect(verdicts, names, ({ verdict, table }) =>
    counted(verdict.check === null ? verdict.count : table),
  );
  // The rows that pass pool their asks per check: one pair per check, made after the tally.
  const asks = new Map<number, { readonly check: GradedCheck; readonly asks: number[] }>();
  for (const { verdict } of verdicts) {
    if (verdict.check !== null) {
      const entry = asks.get(verdict.check.id) ?? { check: verdict.check, asks: [] };
      entry.asks.push(verdict.ask);
      asks.set(verdict.check.id, entry);
    }
  }
  return {
    pairs: [...asks.values()].flatMap((e) => {
      const v = newPair(e.check, 'vanish', median(e.asks));
      return 'pair' in v ? [v.pair] : [];
    }),
    counts: Object.fromEntries(names.map((name) => [name, counts[name] ?? 0])),
  };
};

const ledgerVerdict = (row: LedgerIn): Verdict => {
  if (row.exported) {
    return counted('exported');
  }
  if (!row.matched) {
    return counted('unmatched');
  }
  if (row.check === null) {
    return counted('noPrice');
  }
  const truth = toChaos(row.priceAmount, row.priceCurrency, ratesOf(row.check));
  return truth === null ? counted('unconverted') : newPair(row.check, 'ledger', truth);
};

/** R17: one pair per sale through the newest run's graded check at or before it. */
export const ledgerPairs = (rows: readonly LedgerIn[]): SourceOut =>
  collect(rows, ['exported', 'unmatched', 'noPrice', 'unconverted'], ledgerVerdict);

/** R18: one pair per candidate check, its truth the note in its own item text. */
export const notePairs = (rows: readonly NoteIn[], game: Game = 'poe2'): SourceOut =>
  collect(rows, ['unconverted', 'echo'], (check) => {
    const ask = noteAsk(check.itemText);
    const truth = ask === null ? null : toChaos(ask.amount, ask.currency, ratesOf(check));
    if (ask === null || truth === null) {
      return counted('unconverted');
    }
    return echoes(ask, check, game) ? counted('echo') : newPair(check, 'note', truth);
  });

/** R20: one pair per old item key's candidate, its truth the note through that check's rates. */
export const oldNotePairs = (rows: readonly OldIn[]): SourceOut =>
  collect(rows, ['unconverted'], (check) => {
    const ask = check.note === null ? null : noteAsk(`Note: ${check.note}`);
    const rates = oldRates(check);
    const truth = ask === null || rates === null ? null : toChaos(ask.amount, ask.currency, rates);
    return truth === null || check.low === null
      ? counted('unconverted')
      : oldPair(check, truth, { source: 'old-note', low: check.low });
  });

const harvestVerdict = (check: HarvestIn, maxAgeMs: number): Verdict => {
  const rates = oldRates(check);
  if (check.low === null || rates === null) {
    return counted('noPrice');
  }
  if (check.askTs === null) {
    return counted('unmatched');
  }
  if (check.ts - check.askTs > maxAgeMs) {
    return counted('stale');
  }
  const truth = toChaos(check.askAmount, check.askCurrency, rates);
  return truth === null
    ? counted('unconverted')
    : oldPair(check, truth, { source: 'harvest', low: check.low });
};

/** R21: per listing the latest harvest check against its latest ask at most harvestMaxAgeMs before it (inclusive). */
export const harvestPairs = (rows: readonly HarvestIn[], rule: TruthRule): SourceOut =>
  collect(rows, ['noPrice', 'unmatched', 'stale', 'unconverted'], (check) =>
    harvestVerdict(check, rule.harvestMaxAgeMs),
  );
