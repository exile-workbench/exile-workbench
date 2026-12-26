<script setup lang="ts">
// The Hub shell (S14 R21-R27, HS9): provides HUB_DEPS, reads the screens and the league, paints the 48 px header (title, live chip, game switch, league, Stop daemon), the 200 px nav and the routed screen. The header and the nav stay in view while the window scrolls. Stop replaces the page.
import { HubScreensAnswerSchema, StatusSchema, type HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import { slotOfScreen } from '@exile-workbench/contracts/plugins';
import { computed, onMounted, onUnmounted, provide, ref, watch, watchEffect } from 'vue';
import { nowMs } from './adapters/clock.ts';
import { GAME_LABEL, headerLeague, type LeagueConfig } from './header-league.ts';
import { createLeagueSwitch } from './launcher/league-switch.ts';
import LeagueNotices from './launcher/LeagueNotices.vue';
import { SCREENS } from './screens.ts';
import PluginSlotHost from './screens/plugin/PluginSlotHost.vue';
import { fillOf, usePluginRows } from './screens/plugin/plugin-rows.ts';
import { pluginLoaders, pluginScreenIds } from './screens/plugin/plugin-screens.ts';
import { hubFetch, hubRead, readErrorText, STALE_TEXT, staleToken } from './shell/api.ts';
import { pageBus, type BusClient } from './shell/bus.ts';
import { HUB_DEPS, type HubDeps } from './shell/deps.ts';
import { useHubGame } from './shell/game.ts';
import HubNav from './shell/HubNav.vue';
import { navOf, type RegisteredScreen } from './shell/nav.ts';
import { configureUrl } from './shell/configure-url.ts';
import { stopAll } from './shell/poll.ts';
import ReadFailed from './shell/ReadFailed.vue';
import ReadPending from './shell/ReadPending.vue';
import { landing, pageRoute, writeRoute } from './shell/route.ts';
import { useScrollMemory } from './shell/scroll-memory.ts';
import { shareReads } from './shell/shared-reads.ts';
import StopButton from './shell/StopButton.vue';
import StoppedPage from './shell/StoppedPage.vue';

// The bus client and the reads: the page's own by default; a test hands fakes (HS9).
const props = defineProps<{ bus?: BusClient; deps?: HubDeps }>();

const bus = props.bus ?? pageBus();
const deps = shareReads(
  props.deps ?? { read: hubRead, fetch: hubFetch, on: bus.on, onResync: bus.onResync },
  nowMs,
);
provide(HUB_DEPS, deps);

const { game, setGame } = useHubGame();
const route = pageRoute();
const screens = ref<readonly RegisteredScreen[]>([]);
// The screen list's read: once it answered, a later failure keeps the list that stands.
const list = ref<
  { kind: 'pending' } | { kind: 'failed'; reason: string; busy: boolean } | { kind: 'read' }
>({ kind: 'pending' });
// Null until /status answered: the header names no league, and never says there is none.
const config = ref<LeagueConfig | null>(null);
const failure = ref<string | null>(null);
const stopped = ref(false);
// S16 R41: the active game's league notice under the header.
const leagueSwitch = createLeagueSwitch(deps);
const noticeGames = computed(() => [game.value] as const);

const loadScreens = async (): Promise<void> => {
  const answer = await deps.read('/hub/screens', HubScreensAnswerSchema);
  if (answer.kind === 'ok') {
    screens.value = answer.value.screens;
    list.value = { kind: 'read' };
  } else if (list.value.kind !== 'read') {
    list.value = { kind: 'failed', reason: readErrorText(answer), busy: false };
  }
};
const loadStatus = async (): Promise<void> => {
  const answer = await deps.read('/status', StatusSchema);
  if (answer.kind === 'ok') {
    config.value = answer.value.config;
  }
};
// deps.read answers every failure as a value: a rejection here is a bug, shown in the banner.
const onLoadFault = (error: unknown): void => {
  failure.value = error instanceof Error ? error.message : String(error);
};
const reload = (): void => {
  loadScreens().catch(onLoadFault);
  loadStatus().catch(onLoadFault);
  leagueSwitch.load().catch(onLoadFault);
};
const retry = (): void => {
  if (list.value.kind === 'failed') {
    list.value = { ...list.value, busy: true };
  }
  reload();
};
const offSettings = deps.on('settings.changed', reload);

// S48 R13: a ready plugin's screen after the built-in ones; keyed on the ids' text, so a resync remounts nothing.
const pluginIds = computed(() => pluginScreenIds(screens.value).join('\n'));
const loaders = computed(() => ({
  ...SCREENS,
  ...pluginLoaders(pluginIds.value.split('\n').filter((id) => id !== '')),
}));
// R21: a page that is not built is no menu entry, unless a plugin's view stands in for it.
const isEmpty = (screen: RegisteredScreen): boolean => screen.noData[game.value] !== undefined;
const pluginRows = usePluginRows(
  deps,
  () =>
    screens.value
      .filter(isEmpty)
      .map(slotOfScreen)
      .find((slot) => slot !== null) ?? null,
);
const listed = computed(() =>
  screens.value.filter(
    (screen) => !isEmpty(screen) || fillOf(pluginRows.value ?? [], screen, game.value) !== null,
  ),
);
const nav = computed(() => navOf(listed.value, Object.keys(loaders.value), game.value));
// The routed screen when it is registered under its section, else the first shown one (R22).
const current = computed(() => {
  const asked = screens.value.find(
    (screen) => screen.id === route.value.id && screen.section === route.value.section,
  );
  return asked ?? landing(route.value, nav.value);
});
// R22: an address that names no shown screen becomes that of the screen shown instead, and one that names no known game takes the game shown. Not on a later list that lost the
// screen: the place stays, and a plugin back from a restart opens there again.
const named = computed(() => ({
  section: route.value.section,
  id: route.value.id,
  game: route.value.game,
  read: list.value.kind === 'read',
}));
watch(named, () => {
  const shown = current.value;
  if (shown === undefined) {
    return;
  }
  if (shown.id !== route.value.id || shown.section !== route.value.section) {
    writeRoute({ section: shown.section, id: shown.id, query: {}, game: game.value }, 'replace');
  } else if (route.value.game === null) {
    writeRoute({ ...route.value, game: game.value }, 'replace');
  }
});
watchEffect(() => {
  document.title =
    current.value === undefined ? 'Hub' : `${current.value.title} ${GAME_LABEL[game.value]} - Hub`;
});
useScrollMemory();

const live = computed(() => bus.state.value === 'live');
const banner = computed(() => failure.value ?? (staleToken.value ? STALE_TEXT : null));

const pickGame = (next: string): void => {
  if (next === 'poe1' || next === 'poe2') {
    setGame(next satisfies HubGame);
  }
};

const onStopped = (): void => {
  stopped.value = true;
  bus.stop();
  stopAll();
};
const onFailed = (reason: string): void => {
  failure.value = reason;
};

const offResync = deps.onResync(reload);
onMounted(() => {
  reload();
  bus.start();
});
onUnmounted(() => {
  offResync();
  offSettings();
});
</script>

<template>
  <StoppedPage v-if="stopped" />
  <!-- isolate: the sticky header stays under the tooltips and menus portalled to the body. -->
  <div v-else class="isolate flex min-h-screen w-full flex-col bg-ew-bg text-ew-text">
    <header
      class="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-3 border-b border-ew-border bg-ew-bg px-4"
    >
      <h1 class="text-ew-fs-3 font-medium">Hub</h1>
      <Badge :variant="live ? 'pos' : 'warn'">{{ live ? 'live' : 'reconnecting' }}</Badge>
      <ToggleGroup
        :model-value="game"
        v-bind="{ ariaLabel: 'game' }"
        @update:model-value="pickGame"
      >
        <ToggleGroupItem value="poe1">PoE1</ToggleGroupItem>
        <ToggleGroupItem value="poe2">PoE2</ToggleGroupItem>
      </ToggleGroup>
      <span class="text-ew-2">{{ config === null ? '' : headerLeague(game, config) }}</span>
      <div class="ml-auto flex items-center gap-3">
        <a
          :href="configureUrl(game)"
          class="rounded-sm px-2 py-1 text-ew-fs-2 text-ew-2 hover:text-ew-text hover:underline"
          >Configure</a
        >
        <StopButton @stopped="onStopped" @failed="onFailed" />
      </div>
    </header>
    <div class="flex w-full flex-1">
      <HubNav
        :nav="nav"
        :current-id="current?.id"
        :game="game"
        class="sticky top-12 h-[calc(100vh-3rem)] overflow-y-auto overscroll-contain [scrollbar-width:thin]"
      />
      <div class="min-w-0 flex-1">
        <Banner v-if="banner !== null" kind="error" :text="banner" class="mx-4 mt-4" />
        <LeagueNotices
          v-if="list.kind !== 'failed'"
          :games="noticeGames"
          :state="leagueSwitch"
          class="mx-4 mt-4"
        />
        <section class="min-w-0 p-4">
          <PluginSlotHost
            v-if="current !== undefined"
            :screen="current"
            :game="game"
            :query="route.query"
            :loaders="loaders"
          />
          <ReadPending v-else-if="list.kind === 'pending'" />
          <ReadFailed
            v-else-if="list.kind === 'failed' && banner === null"
            :reason="list.reason"
            :busy="list.busy"
            @retry="retry"
          />
          <p v-else-if="list.kind === 'read'" class="text-ew-2">no screens yet</p>
        </section>
      </div>
    </div>
  </div>
</template>
