// checkAnswer (S8 R7, S17 R2, S37 R11): one downloaded answer joins a pass only as a valid overview of its type, a unique type's
// as a stash overview, quoted in divines or in exalted (the pass re-bases those at its own Currency's rate). The byte cap and timeout are the transport's.
import {
  NinjaExchangeOverviewSchema,
  NinjaStashOverviewSchema,
  isUniqueType,
  parseJson,
  type ContractViolation,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaStashOverview,
  type NinjaType,
  type NinjaUniqueType,
  type Result,
} from '@exile-workbench/contracts';
import { exaltedPerDivineOf, exchangeInDivines, isExaltedQuoted, isPositive } from './rebase.ts';

/** Why an answer is a failure of its type (R6): never joins the pass. */
export type AnswerFailure =
  | { readonly kind: 'status'; readonly status: number }
  | { readonly kind: 'not-overview'; readonly violation: ContractViolation }
  | { readonly kind: 'no-lines' }
  | { readonly kind: 'not-divine'; readonly primary: string | null }
  /** `divine`: a Currency quoted in exalted without a usable divine row (S37 R11: > 1, at most 1e6, matching `rates.divine`). */
  | { readonly kind: 'no-rate'; readonly rate: 'chaos' | 'exalted' | 'divine' }
  | { readonly kind: 'no-items' };

const OK_STATUS = 200;

const fail = (error: AnswerFailure): Result<never, AnswerFailure> => ({ ok: false, error });

/** S37 R11: quoted in divines, or in exalted (re-based to divines when the pass is derived). */
const isReadableUnit = (primary: string | undefined): boolean =>
  primary === 'divine' || primary === 'exalted';

const notDivine = (core: { readonly primary?: string } | undefined): AnswerFailure => ({
  kind: 'not-divine',
  primary: core?.primary ?? null,
});

/**
 * Currency carries the pass rates: lines, a divine or exalted core, finite chaos per divine > 0, and exalted per divine in
 * (1, 1000000] agreeing with its inverse within 5 % (rebase.ts `exaltedPerDivineOf`, S37 R11).
 */
const checkCurrency = (overview: NinjaExchangeOverview): AnswerFailure | null => {
  if (overview.lines.length === 0) {
    return { kind: 'no-lines' };
  }
  if (!isReadableUnit(overview.core?.primary)) {
    return notDivine(overview.core);
  }
  // The base's order for a divine-quoted answer: chaos before exalted (review W5).
  if (!isExaltedQuoted(overview) && !isPositive(overview.core?.rates?.['chaos'])) {
    return { kind: 'no-rate', rate: 'chaos' };
  }
  // S37 R11: read in divines at its own divine row, so the rates checked are the ones the pass derives.
  const exaltedPerDivine = exaltedPerDivineOf(overview);
  if (exaltedPerDivine === null) {
    return { kind: 'no-rate', rate: isExaltedQuoted(overview) ? 'divine' : 'exalted' };
  }
  const rates = exchangeInDivines(overview, exaltedPerDivine).core?.rates;
  return isPositive(rates?.['chaos']) ? null : { kind: 'no-rate', rate: 'chaos' };
};

/** Another type with no lines is a type with no market, valid. With lines it is quoted in divines or exalted and names its items. */
const checkOther = (overview: NinjaExchangeOverview): AnswerFailure | null => {
  if (overview.lines.length === 0) {
    return null;
  }
  if (!isReadableUnit(overview.core?.primary)) {
    return notDivine(overview.core);
  }
  return overview.items === undefined ? { kind: 'no-items' } : null;
};

/** A unique type (R2): any lines (none is valid), quoted in divines or exalted when it has some. A line's members never fail it. */
const checkUnique = (
  type: NinjaUniqueType,
  body: string,
): Result<NinjaStashOverview, AnswerFailure> => {
  const parsed = parseJson(body, NinjaStashOverviewSchema, `NinjaStashOverview ${type}`);
  if (!parsed.ok) {
    return fail({ kind: 'not-overview', violation: parsed.error });
  }
  const overview = parsed.value;
  if (overview.lines.length > 0 && !isReadableUnit(overview.core?.primary)) {
    return fail(notDivine(overview.core));
  }
  return parsed;
};

type Answer = { readonly status: number; readonly body: string };

const checkExchange = (
  type: NinjaExchangeType,
  body: string,
): Result<NinjaExchangeOverview, AnswerFailure> => {
  const parsed = parseJson(body, NinjaExchangeOverviewSchema, 'NinjaExchangeOverview');
  if (!parsed.ok) {
    return fail({ kind: 'not-overview', violation: parsed.error });
  }
  const failure = type === 'Currency' ? checkCurrency(parsed.value) : checkOther(parsed.value);
  return failure === null ? parsed : fail(failure);
};

/** An exchange type answers its exchange overview, a unique type its stash overview (the overloads pair them for a caller). */
export function checkAnswer(
  type: NinjaExchangeType,
  answer: Answer,
): Result<NinjaExchangeOverview, AnswerFailure>;
export function checkAnswer(
  type: NinjaUniqueType,
  answer: Answer,
): Result<NinjaStashOverview, AnswerFailure>;
export function checkAnswer(
  type: NinjaType,
  answer: Answer,
): Result<NinjaExchangeOverview | NinjaStashOverview, AnswerFailure>;
export function checkAnswer(
  type: NinjaType,
  answer: Answer,
): Result<NinjaExchangeOverview | NinjaStashOverview, AnswerFailure> {
  if (answer.status !== OK_STATUS) {
    return fail({ kind: 'status', status: answer.status });
  }
  return isUniqueType(type) ? checkUnique(type, answer.body) : checkExchange(type, answer.body);
}
