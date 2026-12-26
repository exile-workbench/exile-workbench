// useEconomyRange (S15c R23, R30): the price range in the unit the table shows over a floor and a cap kept in chaos, written 250 ms after it settles.
import { stepFor } from '@exile-workbench/ui/components/range-slider';
import { computed, onUnmounted, ref, type ComputedRef, type Ref } from 'vue';
import { ceilingOf } from './economy-view.ts';

const RANGE_MS = 250;
// The rounding keeps a floor of 3 from reading 2.9999999999999996.
const DIGITS = 12;

type Prices = {
  /** The floor and the cap in chaos, a cap of 0 being none. */
  readonly min: Ref<number>;
  readonly max: Ref<number>;
  /** The highest price known, in chaos. */
  readonly top: Readonly<Ref<number>>;
  /** Nobody knows yet how high the prices go: no upper bound reads Infinity. */
  readonly open: () => boolean;
  /** Chaos per shown unit. */
  readonly unitChaos: () => number;
};

export const useEconomyRange = (
  prices: Prices,
): {
  readonly track: ComputedRef<{ readonly step: number; readonly max: number }>;
  readonly range: ComputedRef<[number, number]>;
  readonly onRange: (next: [number, number]) => void;
  /** Drops what has not settled, the address untouched. */
  readonly cancel: () => void;
  readonly clear: () => void;
} => {
  const { min, max, top, open, unitChaos } = prices;
  // The thumbs moved and not settled yet, in chaos: another unit or a dearer line changes what the range shows, never what was picked.
  const moved = ref<{ readonly min?: number; readonly max?: number }>({});
  const timer = ref<number | undefined>(undefined);
  const inUnit = (chaos: number): number => Number((chaos / unitChaos()).toPrecision(DIGITS));
  // What a field shows: cents of a unit, three digits under one unit.
  const shown = (chaos: number): number => {
    const v = inUnit(chaos);
    return v >= 1 ? Math.round(v * 100) / 100 : Number(v.toPrecision(3));
  };
  const inChaos = (v: number): number => Number((v * unitChaos()).toPrecision(DIGITS));
  const track = computed(() => {
    const highest = inUnit(
      Math.max(top.value, moved.value.min ?? min.value, moved.value.max ?? max.value),
    );
    const step = stepFor(highest, { integer: false });
    return { step, max: ceilingOf(highest, step) };
  });
  const end = computed(() => (open() ? Number.POSITIVE_INFINITY : track.value.max));
  const range = computed((): [number, number] => {
    const cap = moved.value.max ?? max.value;
    return [shown(moved.value.min ?? min.value), cap === 0 ? end.value : shown(cap)];
  });
  const cancel = (): void => {
    window.clearTimeout(timer.value);
    moved.value = {};
  };
  // R30: the range reaches the address 250 ms after it settles: the floor asks the daemon, the cap filters here.
  const onRange = ([lo, hi]: [number, number]): void => {
    const [loBefore, hiBefore] = range.value;
    moved.value = {
      ...moved.value,
      ...(lo === loBefore ? {} : { min: inChaos(lo) }),
      ...(hi === hiBefore ? {} : { max: hi >= end.value ? 0 : inChaos(hi) }),
    };
    window.clearTimeout(timer.value);
    timer.value = window.setTimeout(() => {
      min.value = moved.value.min ?? min.value;
      max.value = moved.value.max ?? max.value;
      moved.value = {};
    }, RANGE_MS);
  };
  const clear = (): void => {
    cancel();
    min.value = 0;
    max.value = 0;
  };
  onUnmounted(() => {
    window.clearTimeout(timer.value);
  });
  return { track, range, onRange, cancel, clear };
};
