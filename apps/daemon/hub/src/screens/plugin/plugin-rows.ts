// usePluginRows, fillOf (S48 R31-R33): the plugins of GET /v1/plugins, and the one whose view stands in for a built-in screen. The slot host and the shell's menu read both here.
import type { HubGame } from '@exile-workbench/contracts';
import {
  PluginsAnswerSchema,
  slotOfScreen,
  type PluginRow,
  type PluginSlot,
} from '@exile-workbench/contracts/plugins';
import { onUnmounted, ref, watch, type Ref } from 'vue';
import type { HubDeps } from '../../shell/deps.ts';
import type { RegisteredScreen } from '../../shell/nav.ts';

type Fill = { readonly name: string; readonly page: string; readonly slot: PluginSlot };

/** The ready plugin that fills the screen's slot for the game, null when none does. */
export const fillOf = (
  rows: readonly PluginRow[],
  screen: Pick<RegisteredScreen, 'section' | 'id'>,
  game: HubGame,
): Fill | null => {
  const place = slotOfScreen(screen);
  for (const { name, state, slots = [] } of rows) {
    const fills = slots.find((each) => each.slot === place && each.game === game);
    if (state === 'ready' && fills?.takenBy === null && fills.page !== null) {
      return { name, page: fills.page, slot: fills.slot };
    }
  }
  return null;
};

/** The rows, read while `place` names a slot and again on each resync; null until the first read ended. */
export const usePluginRows = (
  deps: Pick<HubDeps, 'read' | 'onResync'>,
  place: () => PluginSlot | null,
): Ref<readonly PluginRow[] | null> => {
  const rows = ref<readonly PluginRow[] | null>(null);
  // Two reads can overlap over a reconnect: the list of the later one stands, whichever answers last.
  const lastAsked = ref(0);
  const lastShown = ref(0);
  const read = async (): Promise<void> => {
    lastAsked.value += 1;
    const asked = lastAsked.value;
    const answer = await deps.read('/v1/plugins', PluginsAnswerSchema);
    if (answer.kind === 'ok' && asked > lastShown.value) {
      lastShown.value = asked;
      rows.value = answer.value.plugins;
    }
    // A read that fails keeps what stands: the reconnect reads again.
    rows.value ??= [];
  };
  const start = (): void => {
    if (place() !== null) {
      read().catch(() => {
        rows.value ??= [];
      });
    }
  };
  watch(place, start, { immediate: true });
  onUnmounted(deps.onResync(start));
  return rows;
};
