// What a copied waystone takes from the player's build (S40 R29): one measurement at a time, the newest ask ends the older one: createWaystoneAsk, measureOver, WAYSTONE_OFF.
import type { Result } from '@exile-workbench/contracts';
import type {
  WaystoneDanger,
  WaystoneModifier,
  WaystoneWhole,
} from '@exile-workbench/contracts/pob';
import { measureWaystone, type WaystoneDeps } from '@exile-workbench/pob';
import type { FastifyBaseLogger } from 'fastify';
import { waystoneBuildOf, type HeldBuilds } from './waystone-build.ts';
import type { RefreshOf } from './fresh-character.ts';
import { modifierLinesOf } from './waystone-item.ts';

type Measured = {
  readonly modifiers: readonly WaystoneModifier[];
  readonly whole: WaystoneWhole;
};

/** `signal` aborts once a newer ask came or the caller left; the measurement may reject then. */
export type MeasureWaystone = (
  ask: { readonly buildId: string; readonly lines: readonly string[] },
  signal: AbortSignal,
) => Promise<Result<Measured, string>>;

/** The measurement on real engines. What it measured once is held for the daemon's life, by build, words and roll. */
export const measureOver = (deps: Pick<WaystoneDeps, 'engines' | 'builds'>): MeasureWaystone => {
  const held: WaystoneDeps['held'] = new Map();
  return async (ask, signal) => measureWaystone({ ...deps, signal, held }, ask);
};

/** The held builds and the measurement on them. */
export type WaystoneBench = {
  readonly builds: HeldBuilds;
  readonly measure: MeasureWaystone;
  /** The commit of the Path of Building of PoE2 that measures. */
  readonly pin: string;
};

export type WaystoneParts = WaystoneBench & {
  /** R31. It answers at once: no ask waits for the import it begins. */
  readonly refreshOf: RefreshOf;
};

export type AskWaystone = (itemText: string, gone: AbortSignal) => Promise<WaystoneDanger>;

const failed = (reason: string): WaystoneDanger => ({ status: 'failed', reason });

export const WAYSTONE_OFF: WaystoneDanger = {
  status: 'failed',
  reason: 'Path of Building is off in this Exile Workbench.',
} as const;
const REPLACED = 'A newer waystone was copied.';
const NO_ANSWER = 'Path of Building is busy or gave no answer. Copy the waystone again.';

const NOTHING: Measured = {
  modifiers: [],
  whole: { hitsLostPct: 0, damageLostPct: 0, unmeasured: 0 },
} as const;

/** Runs one work at a time. A newer one aborts every older one and starts once those ended. */
const createNewestFirst = () => {
  let newest = new AbortController();
  let last: Promise<unknown> = Promise.resolve();
  return async <T>(gone: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    newest.abort();
    newest = new AbortController();
    const signal = AbortSignal.any([gone, newest.signal]);
    const run = last.then(async () => work(signal));
    last = run.catch(() => undefined);
    return run;
  };
};

const dangerOf = async (
  { builds, measure, refreshOf, pin }: WaystoneParts,
  lines: readonly string[],
  signal: AbortSignal,
): Promise<Result<WaystoneDanger, string>> => {
  const found = await waystoneBuildOf(builds, pin);
  const refresh = refreshOf(found);
  if (found === null) {
    return { ok: true, value: { status: 'no-build' } };
  }
  const buildId = found.id;
  const build = { ...found.shown, ...(refresh === null ? {} : { refresh }) };
  const measured =
    lines.length === 0
      ? { ok: true as const, value: NOTHING }
      : await measure({ buildId, lines }, signal);
  return measured.ok ? { ok: true, value: { status: 'ok', build, ...measured.value } } : measured;
};

/** Never rejects: a fault is logged with its cause and answered in the player's words. */
export const createWaystoneAsk = (
  parts: WaystoneParts,
  logger: Pick<FastifyBaseLogger, 'warn'>,
): AskWaystone => {
  const newestFirst = createNewestFirst();
  const measuredOn = async (
    lines: readonly string[],
    signal: AbortSignal,
  ): Promise<WaystoneDanger> => {
    const isOver = (): boolean => signal.aborted;
    if (isOver()) {
      return failed(REPLACED);
    }
    let danger: Result<WaystoneDanger, unknown>;
    try {
      danger = await dangerOf(parts, lines, signal);
    } catch (error) {
      danger = { ok: false, error };
    }
    if (danger.ok) {
      return danger.value;
    }
    if (isOver()) {
      return failed(REPLACED);
    }
    logger.warn({ err: danger.error }, 'pob.waystone-failed');
    return failed(NO_ANSWER);
  };
  return async (itemText, gone) =>
    newestFirst(gone, async (signal) => {
      const lines = modifierLinesOf(itemText);
      return lines === null ? { status: 'unidentified' } : measuredOn(lines, signal);
    });
};
