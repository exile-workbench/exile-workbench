// The pass under way (S8 R5, R6, S17 R1): which type to download next and how failures count, an immutable value. A pass
// holds its type list: the 21 NINJA_TYPES at background, the 14 exchange types at click.
import { NINJA_TYPES, type NinjaType } from '@exile-workbench/contracts';

/** What one other type waits after its failed download; the pass goes on meanwhile. */
export const TYPE_RETRY_MS = 60000;

/** What the whole pass waits after a Currency failure or the second failure running. */
export const PASS_HOLD_MS = 300000;

/** Counted failures after which a type is given up for the pass. Never Currency. */
export const MAX_TYPE_FAILURES = 3;

type TypeMap<T> = Readonly<Partial<Record<NinjaType, T>>>;

type Answered = { readonly monoMs: number; readonly bodySha256: string };

type PassState = {
  /** The types this pass downloads, in NINJA_TYPES order. */
  readonly types: readonly NinjaType[];
  readonly answered: TypeMap<Answered>;
  /** Failures that counted against their type (R6). */
  readonly counted: TypeMap<number>;
  /** Types that failed in this pass, counted or not. */
  readonly failedOnce: readonly NinjaType[];
  readonly retryAtMs: TypeMap<number>;
  /** Failures since the last answer. */
  readonly failuresRunning: number;
  /** The lone failure since the last answer: its type's own only if the next download answers. */
  readonly unconfirmed: NinjaType | null;
  readonly holdUntilMs: number | null;
};

type NextStep =
  NinjaType | { readonly wait: 'hold' | 'type-wait'; readonly untilMs: number } | 'complete';

export const newPass = (types: readonly NinjaType[] = NINJA_TYPES): PassState => ({
  types: NINJA_TYPES.filter((type) => types.includes(type)),
  answered: {},
  counted: {},
  failedOnce: [],
  retryAtMs: {},
  failuresRunning: 0,
  unconfirmed: null,
  holdUntilMs: null,
});

const givenUp = (pass: PassState, type: NinjaType): boolean =>
  type !== 'Currency' && (pass.counted[type] ?? 0) >= MAX_TYPE_FAILURES;

/** The types given up for the pass, in table order: the stored pass's `missing`. */
export const missingTypes = (pass: PassState): NinjaType[] =>
  pass.types.filter((type) => givenUp(pass, type));

/**
 * With no failure running: the first lacking type whose retry wait is over, else the wait.
 * @returns the type to download, or the type wait that ends first
 */
const nextUnhindered = (
  pass: PassState,
  lacking: readonly NinjaType[],
  monoMs: number,
): NextStep => {
  const ready = lacking.find((type) => (pass.retryAtMs[type] ?? monoMs) <= monoMs);
  if (ready !== undefined) {
    return ready;
  }
  return { wait: 'type-wait', untilMs: Math.min(...lacking.map((t) => pass.retryAtMs[t] ?? 0)) };
};

/**
 * Currency first and alone. After one failure running the next download witnesses whose it was:
 * a type not yet failed in this pass, else Currency. After two failures running only Currency.
 * @returns the type to download, a wait (the pass's hold or a type's retry) or `complete`
 */
export const nextType = (pass: PassState, monoMs: number): NextStep => {
  if (pass.holdUntilMs !== null && monoMs < pass.holdUntilMs) {
    return { wait: 'hold', untilMs: pass.holdUntilMs };
  }
  if (pass.answered.Currency === undefined) {
    return 'Currency';
  }
  const lacking = pass.types.filter(
    (type) => pass.answered[type] === undefined && !givenUp(pass, type),
  );
  if (lacking.length === 0) {
    return 'complete';
  }
  if (pass.failuresRunning === 0) {
    return nextUnhindered(pass, lacking, monoMs);
  }
  if (pass.failuresRunning === 1) {
    return lacking.find((type) => !pass.failedOnce.includes(type)) ?? 'Currency';
  }
  return 'Currency';
};

/** An answer: it settles a lone failure before it as that type's own. A second answer of a type replaces the first. */
export const recordAnswer = (
  pass: PassState,
  answer: {
    readonly type: NinjaType;
    readonly monoMs: number;
    readonly bodySha256: string;
  },
): PassState => {
  const failed = pass.unconfirmed;
  return {
    ...pass,
    answered: {
      ...pass.answered,
      [answer.type]: { monoMs: answer.monoMs, bodySha256: answer.bodySha256 },
    },
    counted:
      failed === null
        ? pass.counted
        : { ...pass.counted, [failed]: (pass.counted[failed] ?? 0) + 1 },
    failuresRunning: 0,
    unconfirmed: null,
  };
};

/** A failure, nobody's until the next download decides. Currency's, or the second running, holds the pass. */
export const recordFailure = (pass: PassState, type: NinjaType, monoMs: number): PassState => {
  const failuresRunning = pass.failuresRunning + 1;
  const isCurrency = type === 'Currency';
  const held = isCurrency || failuresRunning >= 2 ? { holdUntilMs: monoMs + PASS_HOLD_MS } : {};
  const unconfirmed = failuresRunning === 1 && !isCurrency ? type : null;
  if (isCurrency) {
    return { ...pass, ...held, failuresRunning, unconfirmed };
  }
  return {
    ...pass,
    ...held,
    failuresRunning,
    unconfirmed,
    failedOnce: pass.failedOnce.includes(type) ? pass.failedOnce : [...pass.failedOnce, type],
    retryAtMs: { ...pass.retryAtMs, [type]: monoMs + TYPE_RETRY_MS },
  };
};
