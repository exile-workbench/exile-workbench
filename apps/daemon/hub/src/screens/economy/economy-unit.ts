// useEconomyUnit (S15c R25, S31 R9): the unit the Economy screen prints in: the address's, so a link shows what its sender saw, else this browser's own pick for the game.
import type { HubGame, Result } from '@exile-workbench/contracts';
import {
  computed,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type Ref,
  type WritableComputedRef,
} from 'vue';
import { useQueryState } from '../../shell/query-state.ts';
import { UNITS_OF, type Poe2Unit } from './economy-format.ts';

const UNIT_KEY: Readonly<Record<HubGame, string>> = {
  poe1: 'hub-economy-poe1-unit',
  poe2: 'hub-economy-poe2-unit',
} as const;

const refusedRead = (cause: unknown): Result<never, { readonly cause: unknown }> => ({
  ok: false,
  error: { cause },
});
// R25: the storage's answer, a refusal when it throws (a locked-down profile).
const storedText = (key: string): Result<string | null, { readonly cause: unknown }> => {
  try {
    return { ok: true, value: window.localStorage.getItem(key) };
  } catch (cause) {
    return refusedRead(cause);
  }
};
// R25: `div` when the key is absent, unknown or the storage refuses.
const storedUnit = (game: HubGame): Poe2Unit => {
  const read = storedText(UNIT_KEY[game]);
  return (read.ok ? UNITS_OF[game].find((u) => u === read.value) : undefined) ?? 'div';
};

export const useEconomyUnit = (
  game: () => HubGame,
): {
  readonly unit: Readonly<Ref<Poe2Unit>>;
  readonly units: ComputedRef<readonly Poe2Unit[]>;
  readonly pick: WritableComputedRef<string>;
} => {
  const units = computed(() => UNITS_OF[toValue(game)]);
  const known = (text: string): Poe2Unit | undefined => units.value.find((u) => u === text);
  const own = ref<Poe2Unit>(storedUnit(toValue(game)));
  watch(game, (next) => {
    own.value = storedUnit(next);
  });
  const address = useQueryState<Poe2Unit | ''>('unit', '', (text) => known(text) ?? null);
  const unit = computed(() => known(address.value) ?? own.value);
  // After the render, so the game and the address of one toggle are both the new ones.
  watch(
    [game, address],
    () => {
      if (address.value === '') {
        address.value = own.value;
      }
    },
    { immediate: true, flush: 'post' },
  );
  const pick = computed({
    get: (): string => unit.value,
    set: (next: string) => {
      own.value = known(next) ?? unit.value;
      address.value = own.value;
      try {
        window.localStorage.setItem(UNIT_KEY[toValue(game)], own.value);
      } catch {
        // A refused write keeps the pick for this page only.
      }
    },
  });
  return { unit, units, pick };
};
