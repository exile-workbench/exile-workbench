<script setup lang="ts">
// PluginSlotHost (S48 R31-R33): the routed screen, or in its place the view of the plugin GET /v1/plugins gives the screen's slot to. A screen with no slot reads nothing and goes straight to ScreenHost.
import type { HubGame } from '@exile-workbench/contracts';
import { slotOfScreen, type PluginView } from '@exile-workbench/contracts/plugins';
import { computed, type Component } from 'vue';
import { useHubDeps } from '../../shell/deps.ts';
import type { RegisteredScreen } from '../../shell/nav.ts';
import ScreenHost from '../../shell/ScreenHost.vue';
import type { PageAnswer } from './plugin-host.ts';
import { fillOf, usePluginRows } from './plugin-rows.ts';
import PluginPage from './PluginPage.vue';

const props = defineProps<{
  screen: RegisteredScreen;
  game: HubGame;
  query: Readonly<Record<string, string>>;
  loaders: Readonly<Record<string, () => Promise<Component>>>;
}>();

// A game the screen does not serve has no slot either.
const place = computed(() =>
  props.screen.games.includes(props.game) ? slotOfScreen(props.screen) : null,
);
// Null until the first read ended: the screen's own note never flashes before a view.
const rows = usePluginRows(useHubDeps(), () => place.value);

const shown = computed(() => fillOf(rows.value ?? [], props.screen, props.game));

// A view takes its game and query once, so a change of either mounts it anew, as a new page URL does.
const viewKey = computed(() => JSON.stringify([shown.value, props.game, props.query]));
const viewIn = (slot: PluginView['slot']): PluginView => ({
  slot,
  game: props.game,
  query: { ...props.query },
});
const pageOf = async (): Promise<PageAnswer> =>
  Promise.resolve(
    shown.value === null ? { kind: 'none' } : { kind: 'page', url: shown.value.page },
  );
</script>

<template>
  <PluginPage
    v-if="shown !== null"
    :key="viewKey"
    :name="shown.name"
    :page="pageOf"
    :view="viewIn(shown.slot)"
  />
  <ScreenHost
    v-else-if="place === null || rows !== null"
    :screen="props.screen"
    :game="props.game"
    :query="props.query"
    :loaders="props.loaders"
  />
</template>
