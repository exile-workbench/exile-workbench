// What a set may not take away from the build: everything a row calls broken, the resistances that are at their cap now, and the floors of the caller. The margins say how far each of the countable ones is from breaking.
import { numberOf, numberText } from '../../answers/value.ts';
import { HIS_OUTPUT } from '../../answers/squire.ts';
import { isChaosInoculated } from '../../compare/breaks.ts';
import type { Measurement, Outputs } from '../../engine/protocol.ts';
import type { Loss, Row } from '../../measure/row.ts';
import { outputsAfter } from '../plan/slot-plan.ts';
import type { Broken } from './sets.ts';

/** A floor of the caller, by PoB's name of the output. */
export type Hold = { readonly stat: string; readonly least: number };

const ELEMENTS = ['Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const ATTRIBUTES = ['Str', 'Dex', 'Int'] as const;
const NOISE = 1e-9;
/** An endless margin is only a big one: the search adds margins up. */
const ENDLESS = 1e9;

type Margin = (outputs: Outputs) => number;

type RulesAsk = {
  readonly base: Measurement;
  readonly hold: readonly Hold[];
  /** What cannot be worn yet is let in. */
  readonly later: boolean;
};

export type SetRules = {
  /** How far a state is from breaking each countable rule, below 0 = broken. */
  readonly marginsOf: (row: Pick<Row, 'moved'>) => readonly number[];
  readonly brokenBy: (row: Row) => readonly Broken[];
  /** The resistances that are at their cap now, so that they are held. */
  readonly capped: readonly string[];
};

const missing = (outputs: Outputs, type: string): number =>
  numberOf(outputs, `Missing${type}Resist`) ?? 0;

/** Those at their cap. Chaos resistance does nothing for a character that is immune to chaos. */
const cappedIn = (outputs: Outputs): readonly string[] =>
  ELEMENTS.filter(
    (type) =>
      numberOf(outputs, `${type}Resist`) !== null &&
      missing(outputs, type) <= 0 &&
      !(type === 'Chaos' && isChaosInoculated(outputs)),
  );

/**
 * What a monster's resistance is held to with nothing on it, the Squire's too (`vendor/pob2/src/Data/Misc.lua:392`). PoB is not
 * asked for his own cap, so what stands over this one is not held.
 */
const HIS_CAP = 75;

/** His resistances that are at their cap now. */
export const squireHolds = ({ outputs }: Measurement): readonly Hold[] =>
  ELEMENTS.map((type) => `${HIS_OUTPUT}${type}Resist`)
    .filter((stat) => (numberOf(outputs, stat) ?? 0) >= HIS_CAP)
    .map((stat) => ({ stat, least: HIS_CAP }));

const lessBy = (outputs: Outputs, name: string, need: string): number =>
  (numberOf(outputs, name) ?? 0) - (numberOf(outputs, need) ?? 0);

const holdMargin = ({ stat, least }: Hold, outputs: Outputs): number =>
  (numberOf(outputs, stat) ?? -Infinity) - least;

const marginsIn = (
  now: Outputs,
  capped: readonly string[],
  hold: readonly Hold[],
): readonly Margin[] => {
  const has = (name: string): boolean => numberOf(now, name) !== null;
  return [
    // The total stands past the cap: the capped number hides what can be lost.
    ...capped
      .filter((type) => has(`${type}ResistTotal`))
      .map((type): Margin => {
        const cap = numberOf(now, `${type}Resist`) ?? 0;
        return (outputs) => (numberOf(outputs, `${type}ResistTotal`) ?? 0) - cap;
      }),
    ...['SpiritUnreserved'].filter(has).map(
      (name): Margin =>
        (outputs) =>
          numberOf(outputs, name) ?? 0,
    ),
    ...ATTRIBUTES.filter((name) => has(name) && has(`Req${name}`)).map(
      (name): Margin =>
        (outputs) =>
          lessBy(outputs, name, `Req${name}`),
    ),
    ...hold.map(
      (each): Margin =>
        (outputs) =>
          holdMargin(each, outputs),
    ),
  ];
};

/** A row calls any fall of a resistance under its cap broken: here only one that is at its cap now is held, by its own rule. */
const lossesHeld = (
  { losses, wearable }: Row,
  { later }: Pick<RulesAsk, 'later'>,
): readonly Broken[] => {
  const isHeld = ({ breaks, kind }: Loss): boolean =>
    breaks && kind !== 'cap' && !(later && kind === 'requirement');
  const held = losses.filter(isHeld);
  const isTold = held.some(({ kind }) => kind === 'requirement');
  return [
    ...held.map(({ what }) => ({ what, text: what })),
    ...(wearable?.ok === false && !isTold && !later
      ? [{ what: 'requirement', text: 'an item of it cannot be worn now' }]
      : []),
  ];
};

const holdText = ({ stat, least }: Hold, outputs: Outputs): string => {
  const is = numberOf(outputs, stat);
  return `${stat} is ${is === null ? 'not computed' : numberText(is)}, it has to be at least ${numberText(least)}`;
};

export const setRules = ({ base, hold, later }: RulesAsk): SetRules => {
  const capped = cappedIn(base.outputs);
  const margins = marginsIn(base.outputs, capped, hold);
  return {
    capped,
    marginsOf: (row) => {
      const outputs = outputsAfter(base, row);
      return margins.map((margin) => Math.max(-ENDLESS, Math.min(ENDLESS, margin(outputs))));
    },
    brokenBy: (row) => {
      const outputs = outputsAfter(base, row);
      return [
        ...lossesHeld(row, { later }),
        ...capped
          .filter((type) => missing(outputs, type) > 0)
          .map((type) => ({
            what: `${type} resistance`,
            text: `${type} resistance ${numberText(missing(outputs, type))}% under its cap`,
          })),
        ...hold
          .filter((each) => holdMargin(each, outputs) < -NOISE * Math.abs(each.least))
          .map((each) => ({ what: `hold ${each.stat}`, text: holdText(each, outputs) })),
      ];
    },
  };
};
