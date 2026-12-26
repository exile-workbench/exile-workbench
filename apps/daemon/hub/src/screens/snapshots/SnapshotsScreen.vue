<script setup lang="ts">
// The Snapshots screen (S31 R7, R8): the stash walks newest first, the picked one's items, or what changed between two.
import type { HubGame } from '@exile-workbench/contracts';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { headGutter, WindowedRows } from '@exile-workbench/ui/components/windowed-rows';
import { computed, onMounted, onUnmounted, shallowRef } from 'vue';
import NoLeague from '../shared/NoLeague.vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import StateChip from '../shared/StateChip.vue';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { fmtDateTime } from '../../shell/time.ts';
import WatchOff from '../shared/WatchOff.vue';
import { NO_SNAPSHOT, STASH_WATCH, type StashSnapshot } from '../stash/stash-view.ts';
import SnapshotDetailPanel from './SnapshotDetailPanel.vue';
import {
  createSnapshotsLoader,
  type SnapshotDetail,
  type SnapshotsState,
} from './snapshots-load.ts';
import { snapshotCells } from './snapshots-view.ts';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 60_000;
const ROW_PX = 32;
const SHOWN = 14;
const GRID = 'grid grid-cols-[9rem_6rem_8rem_3rem_minmax(0,1fr)] gap-6 px-2';

const deps = useHubDeps();
const loader = createSnapshotsLoader({ read: deps.read, readErrorText });
const state = shallowRef<SnapshotsState>(loader.state());
const picked = shallowRef<readonly StashSnapshot[]>(loader.picked());
const detail = shallowRef<SnapshotDetail>(loader.detail());
const reading = shallowRef(loader.reading());
loader.onChange(() => {
  state.value = loader.state();
  reading.value = loader.reading();
  picked.value = loader.picked();
  detail.value = loader.detail();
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
// The one failure of the screen: nothing read yet, or a re-read that keeps the held list.
const failure = computed(() =>
  state.value.kind === 'error' ? state.value.text : (ready.value?.failure ?? null),
);
const rows = computed(() => ready.value?.rows ?? []);
const beside = computed(() => rows.value.length > 0 || detail.value.kind !== 'none');
const pickedIds = computed(() => new Set(picked.value.map((s) => s.id)));
const emptyText = computed(() =>
  (ready.value?.page ?? 1) === 1 ? NO_SNAPSHOT : 'no older snapshot',
);
const detailTitle = computed(() => {
  const d = detail.value;
  switch (d.kind) {
    case 'items':
      return `Items of ${fmtDateTime(d.snapshot.takenAtMs)}`;
    case 'diff':
      return `Change from ${fmtDateTime(d.from.takenAtMs)} to ${fmtDateTime(d.to.takenAtMs)}`;
    case 'none':
    case 'loading':
    case 'pruned':
    case 'error':
      return 'Snapshot';
  }
});
// The list's scroll box: the head over it reserves the same scrollbar.
const bodyPx = computed(() => Math.min(rows.value.length, SHOWN) * ROW_PX);
</script>

<template>
  <div :class="['grid w-full grid-cols-1 items-start gap-4', beside ? '2xl:grid-cols-2' : '']">
    <Panel title="Snapshots">
      <template #actions>
        <template v-if="ready !== null && (ready.page > 1 || ready.next !== null)">
          <span class="text-ew-fs-2 text-ew-2">page {{ ready.page }}</span>
          <Button variant="outline" :disabled="ready.page === 1" @click="loader.newer"
            >Newer</Button
          >
          <Button variant="outline" :disabled="ready.next === null" @click="loader.older"
            >Older</Button
          >
        </template>
      </template>
      <WatchOff :jobs="off" :game="props.game" class="mb-3" />
      <ReadFailed
        v-if="failure !== null"
        :reason="failure"
        :busy="reading"
        class="mb-3"
        @retry="loader.start"
      />
      <NoLeague v-if="state.kind === 'no-league'" game="poe1" />
      <ReadPending v-else-if="state.kind === 'loading'" />
      <p v-else-if="ready !== null && rows.length === 0" class="text-ew-fs-2 text-ew-2">
        {{ emptyText }}
      </p>
      <div v-else-if="ready !== null" class="w-full text-ew-fs-2">
        <div
          :class="[
            GRID,
            'h-8 items-center border-b border-ew-border text-ew-2',
            headGutter(rows.length, ROW_PX, bodyPx),
          ]"
        >
          <TableHead as="div">Taken</TableHead>
          <TableHead as="div">State</TableHead>
          <TableHead as="div" align="right">Total</TableHead>
          <TableHead as="div" align="right">Tabs</TableHead>
          <TableHead as="div">Error</TableHead>
        </div>
        <WindowedRows :items="rows" :row-height="ROW_PX" :height="bodyPx">
          <template #row="{ item: snapshot }">
            <button
              v-for="r in [snapshotCells(snapshot)]"
              :key="r.when"
              type="button"
              :aria-pressed="pickedIds.has(snapshot.id)"
              :class="[
                GRID,
                'h-full w-full items-center border-b border-ew-border text-left tabular-nums hover:bg-ew-hover',
                pickedIds.has(snapshot.id) ? 'bg-ew-control font-medium' : '',
              ]"
              @click="loader.pick(snapshot)"
            >
              <span class="text-ew-text">{{ r.when }}</span>
              <span
                ><StateChip :variant="r.state.tone">{{ r.state.text }}</StateChip></span
              >
              <span class="text-right">{{ r.total }}</span>
              <span class="text-right text-ew-2">{{ r.tabs }}</span>
              <span class="min-w-0 truncate text-ew-2" :title="r.error">{{ r.error }}</span>
            </button>
          </template>
        </WindowedRows>
      </div>
    </Panel>
    <Panel v-if="beside" :title="detailTitle">
      <SnapshotDetailPanel :detail="detail" />
    </Panel>
  </div>
</template>
