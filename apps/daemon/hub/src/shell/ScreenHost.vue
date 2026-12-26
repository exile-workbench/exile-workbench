<script setup lang="ts">
// ScreenHost (S14 R23, HS2): mounts the routed screen with { game, query }. A game the screen does not serve paints `<title> serves <game> only`, a noData game its empty state without mounting, a rejected import the reload line, a slow one Loading.
import type { HubGame } from '@exile-workbench/contracts';
import { computed, defineAsyncComponent, defineComponent, h, type Component } from 'vue';
import type { RegisteredScreen } from './nav.ts';
import ReadPending from './ReadPending.vue';

const props = defineProps<{
  screen: RegisteredScreen | undefined;
  game: HubGame;
  query: Readonly<Record<string, string>>;
  loaders: Readonly<Record<string, () => Promise<Component>>>;
}>();

const LABEL = { poe1: 'PoE1', poe2: 'PoE2' } as const;

const FailedScreen: Component = defineComponent({
  render: () => h('p', { class: 'text-ew-neg' }, 'the screen did not load: reload the page'),
});

// Keyed on the id alone: a resync hands an equal screen as a new object, and a new async component would remount it.
const screenId = computed(() => props.screen?.id);
const loaded = computed(() => {
  const id = screenId.value;
  const loader = id === undefined ? undefined : props.loaders[id];
  return loader === undefined
    ? null
    : defineAsyncComponent({
        loader,
        errorComponent: FailedScreen,
        // ReadPending waits its own 300 ms.
        loadingComponent: ReadPending,
        delay: 0,
      });
});

const view = computed(() => {
  const screen = props.screen;
  if (screen === undefined) {
    return { kind: 'none' as const };
  }
  if (!screen.games.includes(props.game)) {
    const served = screen.games.map((game) => LABEL[game]).join(' and ');
    return { kind: 'note' as const, text: `${screen.title} serves ${served} only` };
  }
  const note = screen.noData[props.game];
  if (note !== undefined) {
    return { kind: 'note' as const, text: `no ${LABEL[props.game]} data: ${note}` };
  }
  const component = loaded.value;
  return component === null ? { kind: 'none' as const } : { kind: 'screen' as const, component };
});
</script>

<template>
  <p v-if="view.kind === 'note'" class="text-ew-2">{{ view.text }}</p>
  <component
    :is="view.component"
    v-else-if="view.kind === 'screen'"
    :key="props.screen?.id"
    :game="props.game"
    :query="props.query"
  />
</template>
