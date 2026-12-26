// S8 Task 5 (R13): the spike guard, applied once at write over the 6 newest earlier rows' price tables.
import type { NinjaPriceTable } from '@exile-workbench/contracts';

type Lines = NinjaPriceTable['lines'];
type Line = Lines[string];

const HISTORY_ROWS = 6;
const MIN_POINTS = 3;
const SPIKE_FACTOR = 10;

// The three core ids by their Currency-overview item names: `lines` is keyed by name.
const isCoreLine = (name: string, line: Line): boolean =>
  line.type === 'Currency' &&
  (name === 'Chaos Orb' || name === 'Divine Orb' || name === 'Exalted Orb');

const pointsOf = (
  name: string,
  line: Line,
  history: readonly (NinjaPriceTable | null)[],
): number[] =>
  history.slice(0, HISTORY_ROWS).flatMap((row) => {
    const earlier = row === null ? undefined : new Map(Object.entries(row.lines)).get(name);
    if (earlier === undefined || earlier.type !== line.type) {
      return [];
    }
    const point = earlier.spike === undefined ? earlier.divines : earlier.spike.raw;
    return Number.isFinite(point) && point > 0 ? [point] : [];
  });

type GuardInput = {
  readonly history: readonly (NinjaPriceTable | null)[];
  readonly divineChaos: number;
};

const guardLine = (name: string, line: Line, { history, divineChaos }: GuardInput): Line => {
  if (isCoreLine(name, line)) {
    return line;
  }
  const points = pointsOf(name, line, history);
  if (points.length < MIN_POINTS) {
    return line;
  }
  const dearest = Math.max(...points);
  // Strictly greater: exactly 10x is not a spike.
  if (line.divines <= SPIKE_FACTOR * dearest) {
    return line;
  }
  // R11's own order: chaos = divines * divineChaos.
  const chaos = dearest * divineChaos;
  return { ...line, divines: dearest, chaos, spike: { raw: line.divines, dearest } };
};

/** R13: `history` is the 6 newest earlier rows' parsed `prices`, newest first, `null` for a row that does not read. `divineChaos` is this pass's. */
export const applySpikeGuard = (
  lines: Lines,
  history: readonly (NinjaPriceTable | null)[],
  divineChaos: number,
): Lines =>
  Object.fromEntries(
    Object.entries(lines).map(([name, line]) => [
      name,
      guardLine(name, line, { history, divineChaos }),
    ]),
  );
