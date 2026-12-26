<script setup lang="ts">
// The price check (S21 R21, moved from panel/EwPricePanel.vue): owns one block's door. It asks when the item, the body
// the adapter's requestOf answers (the game's unit setting read inside it) or the unique pick changes, a new item object
// being a press; refreshes from the refresh control; auto-copies the final answer by S6 R31 through the host (never a
// provisional, R24); closes the door on unmount. The game lives in the adapter, never here (R2).
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import LeagueNotice from './LeagueNotice.vue';
import PriceBlock from './PriceBlock.vue';
import type { PanelItem, PriceGameAdapter } from './adapter.ts';
import { maybeAutoCopy } from './auto-copy.ts';
import { windowClock } from './limits.ts';
import { createPriceDoor, type DoorOutcome } from './price-door.ts';

const props = defineProps<{ adapter: PriceGameAdapter; item: PanelItem; compact?: boolean }>();

// S16 R41: the game of the item's body, for the league notice above the block.
const game = computed(() => props.adapter.requestOf(props.item).game);

const outcome = shallowRef<DoorOutcome>({
  view: 'idle',
  reply: null,
  canRefresh: false,
  progress: null,
});

/** True while the last ask came from the refresh control: R31 copies a cached answer only then. */
const askedAgain = ref(false);

/** What auto-copy wrote for the current outcome, for the block's mark. */
const autoCopied = ref<string | null>(null);

const door = createPriceDoor({
  // The compact block is the quick widget's (R30).
  caller: props.compact ? 'quick' : 'panel',
  adapter: props.adapter,
  clock: windowClock(),
  onOutcome: (next) => {
    const { host, unitName } = props.adapter;
    // S16 R35: the panel's own re-ask never writes the clipboard; the user may have copied something since.
    autoCopied.value =
      next.reply === null || next.reasked === true
        ? null
        : maybeAutoCopy(
            next.reply,
            { suggestAutoCopy: host.autoCopy(), askedAgain: askedAgain.value, unitName },
            host.setClipboard,
          );
    outcome.value = next;
  },
});

/** A throw on the way is drawn as the fault view, never lost. */
const drawFault = (e: unknown): void => {
  outcome.value = {
    view: 'fault',
    reply: { kind: 'no-answer', cause: e instanceof Error ? e.message : String(e) },
    canRefresh: false,
    progress: null,
  };
};

const ask = (
  item: PanelItem,
  options: { readonly press: boolean; readonly reask?: true },
): void => {
  askedAgain.value = false;
  door.show(item, options).catch(drawFault);
};

// Two sources, compared one by one: the item object, and the body's text (a new array or object on every run would
// re-ask the shown item on any settings read). A new item object is a press.
watch(
  [() => props.item, () => JSON.stringify(props.adapter.requestOf(props.item))],
  ([item], previous) => {
    ask(item, { press: previous[0] !== item });
  },
  { immediate: true },
);

// The block's emits are untyped under Vue 3.2's vue-tsc: its listeners go in as one bound object.
const listeners = {
  onPick: (name: string): void => {
    ask({ ...props.item, unidUnique: name }, { press: false });
  },
  onRefresh: (): void => {
    askedAgain.value = true;
    door.refresh().catch(drawFault);
  },
  onRetry: (): void => {
    askedAgain.value = true;
    door.retry().catch(drawFault);
  },
} as const;

// The mount remounts the check on a new item: the old ask is aborted (S6 R23a).
onUnmounted(() => {
  door.close();
});
</script>

<template>
  <LeagueNotice
    :fetch="adapter.host.fetch"
    :game="game"
    :item="item"
    :compact="compact === true"
    @switched="ask(item, { press: false, reask: true })"
  />
  <PriceBlock
    :outcome="outcome"
    :auto-copied="autoCopied"
    :compact="compact === true"
    :unit-name="adapter.unitName"
    :converts="adapter.converts === true"
    :limits-fetch="adapter.host.fetch"
    v-bind="listeners"
  />
</template>
