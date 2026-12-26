// What every modifier a waystone can have takes from the player's build (S40 R30): measured one by one in the background once somebody asks, never while a price or a copied waystone is asked for: createDangersAsk, DANGERS_OFF.
import type { WaystoneDangers } from '@exile-workbench/contracts/pob';
import { DANGERS_WITHOUT_NUMBER, WORST_ROLLS } from '@exile-workbench/pob';
import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from '../../adapters/clock.ts';
import { createInFlight, waitWhile } from '../../in-flight.ts';
import type { Refresh } from './fresh-character.ts';
import { waystoneBuildOf, type WaystoneBuild } from './waystone-build.ts';
import type { MeasureWaystone, WaystoneParts } from './waystone.ts';

export type AskDangers = () => Promise<WaystoneDangers>;

/** Which builds something measures on now. */
export type MeasuredOn = {
  readonly any: (buildIds: readonly string[]) => boolean;
  readonly during: <T>(buildId: string, work: () => Promise<T>) => Promise<T>;
};

export const createMeasuredOn = (): MeasuredOn => {
  const byBuild = new Map<string, ReturnType<typeof createInFlight>>();
  return {
    any: (buildIds) => buildIds.some((id) => byBuild.get(id)?.any() === true),
    during: async (buildId, work) => {
      const works = byBuild.get(buildId) ?? createInFlight();
      byBuild.set(buildId, works);
      try {
        return await works.during(work);
      } finally {
        if (!works.any()) {
          byBuild.delete(buildId);
        }
      }
    },
  };
};

export type DangersParts = WaystoneParts & {
  /** A price or a copied waystone is asked for: the next modifier waits. */
  readonly isBusy: () => boolean;
  readonly sleep: Clock['sleep'];
  readonly measuredOn: MeasuredOn;
  /** The daemon's stop. */
  readonly stopping: AbortSignal;
};

type Measured = Extract<Awaited<ReturnType<MeasureWaystone>>, { readonly ok: true }>['value'];
type Loss = Pick<Measured['whole'], 'hitsLostPct' | 'atLeast'>;

/** By the modifier, null = no figure of the build shows it. */
type Found = Map<(typeof WORST_ROLLS)[number], Loss | null>;

type Sweep = {
  /** As it was asked for last. */
  readonly build: WaystoneBuild;
  readonly found: Found;
  readonly state: () => 'running' | 'broken' | 'done';
  readonly goOn: () => void;
  readonly end: () => void;
};

export const DANGERS_OFF: WaystoneDangers = { status: 'failed' } as const;

/** The modifier's lines as one state. No loss beside a line without a figure is not known to be none. */
const lossOf = ({ whole }: Measured): Loss | null => {
  const { hitsLostPct, unmeasured, atLeast } = whole;
  return hitsLostPct === 0 && unmeasured > 0
    ? null
    : { hitsLostPct, ...(atLeast === undefined ? {} : { atLeast }) };
};

const answerOf = (
  { build: { shown }, found }: Pick<Sweep, 'build' | 'found'>,
  refresh: Refresh | null,
): WaystoneDangers => {
  const modifiers = [...found].flatMap(([{ lines, search }, loss]) =>
    loss === null ? [] : [{ line: lines.join('\n'), search, ...loss }],
  );
  const unmeasured = DANGERS_WITHOUT_NUMBER + found.size - modifiers.length;
  const build = { ...shown, ...(refresh === null ? {} : { refresh }) };
  return { status: 'ok', build, modifiers, unmeasured };
};

type Asked = {
  readonly buildId: string;
  readonly found: Found;
  /** The modifiers Path of Building gave no answer on once. */
  readonly refused: Set<(typeof WORST_ROLLS)[number]>;
};

/** A stop and a modifier's first failure reject. Its second counts it as not measured. */
const measureOne = async (
  measure: MeasureWaystone,
  { buildId, refused, roll }: Asked & { readonly roll: (typeof WORST_ROLLS)[number] },
  signal: AbortSignal,
): Promise<Loss | null> => {
  try {
    const measured = await measure({ buildId, lines: roll.lines }, signal);
    if (measured.ok) {
      return lossOf(measured.value);
    }
    throw new Error(measured.error);
  } catch (error) {
    signal.throwIfAborted();
    if (refused.has(roll)) {
      return null;
    }
    refused.add(roll);
    throw error;
  }
};

/** Measures what `found` lacks. What is found stays when it rejects. */
const measureAll = async (
  { measure, isBusy, sleep }: DangersParts,
  asked: Asked,
  signal: AbortSignal,
): Promise<void> => {
  const { found, refused } = asked;
  for (const roll of WORST_ROLLS.filter((each) => !found.has(each))) {
    signal.throwIfAborted();
    await waitWhile(isBusy, sleep, signal);
    found.set(roll, await measureOne(measure, { ...asked, roll }, signal));
  }
  // Path of Building itself was down then, not one modifier.
  if ([...found.values()].every((loss) => loss === null)) {
    found.clear();
    refused.clear();
    throw new Error('Path of Building measured none of the modifiers');
  }
};

/** The measurement of one build, begun at once. The cause of a break stands in the log. */
const beginSweep = (
  parts: DangersParts,
  build: WaystoneBuild,
  logger: Pick<FastifyBaseLogger, 'warn'>,
): Sweep => {
  const buildId = build.id;
  const found: Found = new Map();
  const refused: Asked['refused'] = new Set();
  const ended = new AbortController();
  const signal = AbortSignal.any([parts.stopping, ended.signal]);
  let state: ReturnType<Sweep['state']>;
  const goOn = (): void => {
    state = 'running';
    const work = async () => measureAll(parts, { buildId, found, refused }, signal);
    parts.measuredOn.during(buildId, work).then(
      () => {
        state = 'done';
      },
      (error: unknown) => {
        state = 'broken';
        if (!signal.aborted) {
          logger.warn({ err: error }, 'pob.waystone-dangers-failed');
        }
      },
    );
  };
  goOn();
  return {
    ...{ build, found, goOn },
    state: () => state,
    end: () => {
      ended.abort();
    },
  };
};

/**
 * Answers from memory and begins what is missing. One build is measured at a time: another one ends the older measurement.
 * A build's id is its content, so nothing found grows old. Until the figures of a new build are whole the last whole ones
 * stand, under the name of their own build.
 */
export const createDangersAsk = (
  parts: DangersParts,
  logger: Pick<FastifyBaseLogger, 'warn'>,
): AskDangers => {
  let held: Sweep | null = null;
  let whole: Pick<Sweep, 'build' | 'found'> | null = null;
  const sweepOf = (build: WaystoneBuild): Sweep => {
    if (held?.build.id === build.id) {
      // Loaded again, its import has another time.
      held = { ...held, build };
    } else {
      held?.end();
      held = beginSweep(parts, build, logger);
    }
    return held;
  };
  const unfinished = (sweep: Sweep, state: 'running' | 'broken'): WaystoneDangers => {
    if (state === 'broken') {
      // The measurement goes on from where it broke off.
      sweep.goOn();
    }
    if (whole !== null) {
      const isSame = whole.build.character === sweep.build.character;
      return answerOf(whole, isSame ? 'running' : 'another');
    }
    return state === 'broken'
      ? { status: 'failed' }
      : { status: 'measuring', done: sweep.found.size, all: WORST_ROLLS.length };
  };
  return async () => {
    const build = await waystoneBuildOf(parts.builds, parts.pin);
    const refresh = parts.refreshOf(build);
    if (build === null) {
      return { status: 'no-build' };
    }
    const sweep = sweepOf(build);
    const state = sweep.state();
    if (state !== 'done') {
      return unfinished(sweep, state);
    }
    whole = sweep;
    return answerOf(sweep, refresh);
  };
};
