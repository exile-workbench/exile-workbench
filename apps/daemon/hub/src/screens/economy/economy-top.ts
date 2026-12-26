// useEconomyTop (S15c R30): the highest price of the shown game and category, whatever the search, the floor and the order on screen. Pure of vue's templates.
import type { EconomyAnswer, EconomyRow } from '@exile-workbench/contracts';
import { computed, ref, type ComputedRef } from 'vue';
import type { HubRead } from '../../shell/api.ts';
import { topOf } from './economy-view.ts';

export const useEconomyTop = (o: {
  /** The game and the category on screen, as one text. */
  readonly of: () => string;
  /** Reads the dearest lines of that game and category. */
  readonly ask: () => Promise<HubRead<EconomyAnswer>>;
}): {
  /** In chaos, rise only; of the category before while the next one's first answer is under way. */
  readonly top: ComputedRef<number>;
  /** The top is the whole set's, not only the loaded rows'. */
  readonly known: ComputedRef<boolean>;
  /** An answer for the shown game and category came. */
  readonly current: ComputedRef<boolean>;
  /** The loaded rows; `whole` when the dearest of the set are among them. */
  readonly note: (rows: readonly EconomyRow[], o: { readonly whole: boolean }) => void;
} => {
  const held = ref<{ readonly of: string | null; readonly top: number; readonly known: boolean }>({
    of: null,
    top: 0,
    known: false,
  });
  const asking = ref<string | null>(null);
  const current = computed(() => held.value.of === o.of());
  const keep = (rows: readonly EconomyRow[], { whole }: { readonly whole: boolean }): void => {
    const before = current.value ? held.value : { top: 0, known: false };
    held.value = {
      of: o.of(),
      top: Math.max(before.top, topOf(rows)),
      known: before.known || whole,
    };
  };
  // A refused or failed read leaves the end open; the next answer on screen asks again.
  const askWhole = async (of: string): Promise<void> => {
    const r = await o.ask();
    asking.value = null;
    if (r.kind === 'ok' && r.value.state === 'ready' && of === o.of()) {
      keep(r.value.rows, { whole: true });
    }
  };
  return {
    top: computed(() => held.value.top),
    known: computed(() => current.value && held.value.known),
    current,
    note: (rows, scope) => {
      keep(rows, scope);
      const of = o.of();
      if (!held.value.known && asking.value !== of) {
        asking.value = of;
        askWhole(of).catch(() => {
          asking.value = null;
        });
      }
    },
  };
};
