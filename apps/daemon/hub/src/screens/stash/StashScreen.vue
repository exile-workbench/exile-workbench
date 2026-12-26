<script setup lang="ts">
// The Stash screen (S31 R5, R6, R8): the wealth total, its chart and the tracked tabs, read at mount, per 60 s, on a resync and on every stash.snapshot event.
import type { HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { Switch } from '@exile-workbench/ui/components/switch';
import { computed, onMounted, onUnmounted, shallowRef } from 'vue';
import NoLeague from '../shared/NoLeague.vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { fmtDateTime } from '../../shell/time.ts';
import WatchOff from '../shared/WatchOff.vue';
import { createStashLoader, type StashState, type StashWrites } from './stash-load.ts';
import {
  chaosText,
  chartOf,
  divinesText,
  STASH_WATCH,
  tabTypeText,
  wealthOf,
} from './stash-view.ts';
import WealthChart from './WealthChart.vue';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 60_000;

const deps = useHubDeps();
const loader = createStashLoader({ read: deps.read, readErrorText });
const state = shallowRef<StashState>(loader.state());
const writes = shallowRef<StashWrites>(loader.writes());
const reading = shallowRef(loader.reading());
loader.onChange(() => {
  state.value = loader.state();
  reading.value = loader.reading();
  writes.value = loader.writes();
});

onMounted(loader.start);
usePoll(loader.start, POLL_MS);
useResync(loader.start);
const offEvent = deps.on('stash.snapshot', loader.start);
onUnmounted(() => {
  offEvent();
  loader.dispose();
});

const ready = computed(() => (state.value.kind === 'ready' ? state.value : null));
const off = computed(() => (ready.value?.off === true ? [STASH_WATCH] : []));
// The one failure of the screen: nothing read yet, or a re-read that keeps the held rows.
const failure = computed(() =>
  state.value.kind === 'error' ? state.value.text : (ready.value?.failure ?? null),
);
const wealth = computed(() => wealthOf(ready.value?.snapshots ?? []));
const points = computed(() => chartOf(ready.value?.snapshots ?? []));
</script>

<template>
  <div class="flex w-full flex-col gap-4">
    <ReadFailed v-if="failure !== null" :reason="failure" :busy="reading" @retry="loader.start" />
    <Panel v-if="state.kind !== 'error'" title="Stash">
      <WatchOff :jobs="off" :game="props.game" class="mb-3" />
      <NoLeague v-if="state.kind === 'no-league'" game="poe1" />
      <ReadPending v-else-if="state.kind === 'loading'" />
      <p v-else-if="wealth.kind === 'none'" class="text-ew-fs-2 text-ew-2">{{ wealth.text }}</p>
      <div v-else class="flex flex-col gap-4">
        <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span class="tabular-nums text-ew-fs-4 text-ew-text" aria-label="wealth in chaos">{{
            chaosText(wealth.chaos)
          }}</span>
          <span class="tabular-nums text-ew-fs-3 text-ew-2" aria-label="wealth in divines">{{
            divinesText(wealth.divines)
          }}</span>
          <span class="text-ew-fs-2 text-ew-2">{{ wealth.takenAt }}</span>
          <span class="ml-auto text-ew-fs-2 text-ew-2">
            <template v-if="wealth.passAt === null">no poe.ninja pass to price it</template>
            <template v-else>poe.ninja pass of {{ wealth.passAt }}</template>
          </span>
        </div>
        <WealthChart :points="points" />
        <p class="text-ew-fs-2 text-ew-2">{{ wealth.caption }}</p>
      </div>
    </Panel>
    <Panel v-if="ready !== null" title="Tabs">
      <template #actions>
        <Badge v-if="ready.tabsCut" variant="warn">first 1,000 tabs</Badge>
      </template>
      <p v-if="ready.tabs.length === 0" class="text-ew-fs-2 text-ew-2">no stash tab listed yet</p>
      <table v-else class="w-full text-ew-fs-2">
        <thead>
          <tr class="h-8 border-b border-ew-border text-left text-ew-2">
            <TableHead class="w-2/5">Tab</TableHead>
            <TableHead class="pl-4">Type</TableHead>
            <TableHead class="pl-4">Last seen</TableHead>
            <TableHead class="pl-4">Tracked</TableHead>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tab in ready.tabs" :key="tab.id" class="h-10 border-b border-ew-border">
            <td class="max-w-0 truncate text-ew-text" :title="tab.name">{{ tab.name }}</td>
            <td class="pl-4 text-ew-2">{{ tabTypeText(tab.type) }}</td>
            <td class="pl-4 tabular-nums text-ew-2">{{ fmtDateTime(tab.lastSeenAtMs) }}</td>
            <td class="pl-4">
              <div class="flex items-center gap-3">
                <Switch
                  :model-value="tab.tracked"
                  :disabled="writes.busy.has(tab.id)"
                  v-bind="{ ariaLabel: `track ${tab.name}` }"
                  @update:model-value="(tracked) => loader.track(tab.id, { tracked })"
                />
                <span v-if="writes.failed.has(tab.id)" role="alert" class="text-ew-neg">{{
                  writes.failed.get(tab.id)
                }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </Panel>
  </div>
</template>
