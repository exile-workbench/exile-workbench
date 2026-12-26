<script setup lang="ts">
// The My market screen (S15b R8-R18, R23, R25): binds the loader's state, the triage, the filter and the table, read once at mount, polled every 60 s, re-read on a bus resync.
import type { HubGame } from '@exile-workbench/contracts';
import {
  createMyMarketLoader,
  type MyMarketLoader,
  type MyMarketState,
} from '@exile-workbench/contracts/my-market-load';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { SearchField } from '@exile-workbench/ui/components/search-field';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import NoLeague from '../shared/NoLeague.vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { oneOf, useQueryState } from '../../shell/query-state.ts';
import { searchText, useSettledText } from '../shared/settled-text.ts';
import { countText } from '../shared/text.ts';
import WatchOff from '../shared/WatchOff.vue';
import {
  DEFAULT_GROUP,
  DEFAULT_SORT,
  emptyMarketText,
  filterRows,
  GROUPS,
  groupCounts,
  inGroup,
  marketRows,
  shownGroup,
  SORT_KEYS,
  sortRows,
  type GroupKey,
  type SortDir,
  type SortKey,
} from '@exile-workbench/contracts/my-market-view';
import MyMarketTable from './MyMarketTable.vue';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 60_000;
// Longer than any item's name.
const NEEDLE_MAX = 100;

const deps = useHubDeps();
const state = shallowRef<MyMarketState>({ kind: 'loading' });
// From a pressed Retry to the answer it brings.
const retrying = ref(false);
// One loader per game (S31 R4): a disposed one paints nothing, so no row of one game shows under the other.
const loaderOf = (game: HubGame): MyMarketLoader => {
  const made = createMyMarketLoader({
    read: deps.read,
    readErrorText,
    // eslint-disable-next-line no-restricted-properties -- the cells' "now" (R18); HUB_DEPS has no clock (D-S15a-X1)
    nowMs: () => Date.now(),
    game,
  });
  made.onChange(() => {
    state.value = made.state();
    retrying.value = false;
  });
  return made;
};
const loader = shallowRef(loaderOf(props.game));
watch(
  () => props.game,
  (game) => {
    loader.value.dispose();
    state.value = { kind: 'loading' };
    loader.value = loaderOf(game);
    loader.value.start();
  },
);

// The shown group: the user's pick, kept in the address, else the first non-empty one, chosen once on the first loaded answer so a refresh never moves the view.
const ownPick = useQueryState<GroupKey | ''>('group', '', oneOf(GROUPS.map((g) => g.key)));
const opened = ref<GroupKey | null>(null);
// Another game's first answer chooses again.
watch(
  () => props.game,
  () => {
    opened.value = null;
  },
);
const q = useQueryState('q', '', searchText(NEEDLE_MAX));
const { typed, set: setNeedle } = useSettledText({ filter: q, restMs: 0 });
const sort = useQueryState<SortKey>('sort', DEFAULT_SORT.key, oneOf(SORT_KEYS));
const dir = useQueryState<SortDir>('dir', DEFAULT_SORT.dir, oneOf(['asc', 'desc']));

onMounted(() => {
  loader.value.start();
});
usePoll(() => {
  loader.value.poll();
}, POLL_MS);
useResync(() => {
  loader.value.resync();
});
onUnmounted(() => {
  loader.value.dispose();
});

const retry = (): void => {
  retrying.value = true;
  loader.value.resync();
};

const ready = computed(() => (state.value.kind === 'ready' ? state.value : null));
const all = computed(() =>
  ready.value === null ? [] : marketRows(ready.value.answer, ready.value.items),
);
const counts = computed(() => groupCounts(all.value));
watch(ready, (answer) => {
  if (answer !== null && opened.value === null) {
    opened.value = shownGroup(counts.value, null);
  }
});
const group = computed({
  get: (): GroupKey => (ownPick.value === '' ? (opened.value ?? DEFAULT_GROUP) : ownPick.value),
  set: (key: string) => {
    ownPick.value = GROUPS.find((g) => g.key === key)?.key ?? '';
  },
});
const grouped = computed(() => all.value.filter((r) => inGroup(r, group.value)));
const shown = computed(() => sortRows(filterRows(grouped.value, q.value), sort.value, dir.value));
const nowMs = computed(() => ready.value?.nowMs ?? 0);

const pickSort = (key: SortKey): void => {
  const flip = key === sort.value && dir.value === 'desc';
  sort.value = key;
  dir.value = flip ? 'asc' : 'desc';
};
</script>

<template>
  <TooltipProvider>
    <Panel title="My market" class="w-full">
      <template #actions>
        <ToggleGroup
          v-model="group"
          v-bind="{ ariaLabel: 'triage' }"
          class="h-auto min-h-7 flex-wrap justify-end"
        >
          <Tooltip v-for="g in GROUPS" :key="g.key">
            <TooltipTrigger as-child>
              <ToggleGroupItem :value="g.key" class="whitespace-nowrap">
                {{ g.label }}
                <span v-if="ready !== null" class="ml-1 tabular-nums text-ew-2">{{
                  countText(counts[g.key])
                }}</span>
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>{{ g.tip }}</TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <SearchField
          v-model="typed"
          name="my-market-filter"
          placeholder="filter items"
          :maxlength="NEEDLE_MAX"
          v-bind="{ ariaLabel: 'filter items' }"
          class="w-44"
        />
        <Badge v-if="ready?.answer.truncated === true" variant="warn">newest 10,000 listings</Badge>
      </template>
      <WatchOff v-if="ready !== null" :jobs="ready.off" :game="props.game" class="mb-3" />
      <ReadFailed
        v-if="state.kind === 'error'"
        :reason="state.text"
        :busy="retrying"
        @retry="retry"
      />
      <NoLeague v-else-if="state.kind === 'no-league'" :game="props.game" />
      <ReadPending v-else-if="state.kind === 'loading'" />
      <p v-else-if="all.length === 0" class="text-ew-fs-2 text-ew-2">
        {{ emptyMarketText(props.game) }}
      </p>
      <MyMarketTable
        v-else
        :rows="shown"
        :now-ms="nowMs"
        :sort-key="sort"
        :sort-dir="dir"
        @sort="pickSort"
      >
        <template v-if="grouped.length > 0" #empty>
          <span>no item here matches the filter</span>
          <Button variant="outline" @click="setNeedle('')">Clear the filter</Button>
        </template>
      </MyMarketTable>
    </Panel>
  </TooltipProvider>
</template>
