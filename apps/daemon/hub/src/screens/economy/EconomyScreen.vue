<script setup lang="ts">
// The Economy screen (S15c R19 to R28, R30, R32): the category list, the controls and the paged table over GET /hub/data/economy/lines. Every rule is economy-view.ts's, economy-format.ts's or the range slider's.
import {
  EconomyAnswerSchema,
  type EconomyAnswer,
  type EconomyRow,
  type EconomySort,
  type HubGame,
} from '@exile-workbench/contracts';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { Rail, RailItem } from '@exile-workbench/ui/components/rail';
import { RangeSlider } from '@exile-workbench/ui/components/range-slider';
import { SearchField } from '@exile-workbench/ui/components/search-field';
import { Select } from '@exile-workbench/ui/components/select';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { nowMs } from '../../adapters/clock.ts';
import { readErrorText, type HubRead } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import { oneOf, useGameOwnKeys, useQueryState } from '../../shell/query-state.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import NoLeague from '../shared/NoLeague.vue';
import { useSettledText } from '../shared/settled-text.ts';
import { countText } from '../shared/text.ts';
import { categoryHue, categoryLabel, railOf, unitChaos, type Poe2Unit } from './economy-format.ts';
import {
  applyPage,
  asCategory,
  asPrice,
  asSearch,
  ECONOMY_SORTS,
  economyRequest,
  emptyWalk,
  mergePollPage,
  Q_MAX,
  resetWalk,
  seesDearest,
  shownRows,
  unreadableLine,
  type EconomyControls,
  type EconomyWalk,
} from './economy-view.ts';
import { useEconomyRange } from './economy-range.ts';
import { useEconomyUnit } from './economy-unit.ts';
import { useEconomyTop } from './economy-top.ts';
import EconomyFacts from './EconomyFacts.vue';
import EconomyNoPass from './EconomyNoPass.vue';
import EconomyTable from './EconomyTable.vue';

// The rail's first entry: every category.
const ALL = 'all';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 300_000;
// A capped list this short cannot scroll, so it asks for the next page itself.
const SCREENFUL = 30;

const deps = useHubDeps();

const { unit, units, pick: unitPick } = useEconomyUnit(() => props.game);

// A block, a price range and a unit belong to one game's market (S31 R4).
useGameOwnKeys(['category', 'min', 'max', 'unit']);
const category = useQueryState('category', '', asCategory);
const q = useQueryState('q', '', asSearch);
const { typed, set: setSearch } = useSettledText({ filter: q });
const sort = useQueryState<EconomySort>('sort', 'chaos', oneOf(ECONOMY_SORTS));
const dir = useQueryState<'asc' | 'desc'>('dir', 'desc', oneOf(['asc', 'desc']));
// The range in chaos whatever the shown unit; a max of 0 is no cap.
const min = useQueryState('min', 0, asPrice);
const max = useQueryState('max', 0, asPrice);
const controls = computed((): EconomyControls => ({
  category: category.value === '' ? null : category.value,
  q: q.value,
  sort: sort.value,
  dir: dir.value,
  minChaos: min.value,
}));

const walk = shallowRef<EconomyWalk>(emptyWalk());
const answer = shallowRef<EconomyAnswer | null>(null);
const failure = ref<string | null>(null);
// Page reads only (the walk's first page and the next pages): a poll or resync leaves it alone (B-W2).
const pageInFlight = ref(false);
const now = ref(nowMs());
const unmounted = ref(false);
// The daemon answered no to the question itself: a filter of the address may be why.
const refused = ref(false);
// The next page's read failed: Retry asks it again, and so does the table once the failure is gone.
const pageFailed = ref(false);

// The question whose first rows are the dearest of the category.
const dearest = computed((): EconomyControls => ({
  ...controls.value,
  q: '',
  sort: 'chaos',
  dir: 'desc',
  minChaos: 0,
}));
const {
  top,
  known: topKnown,
  current: topCurrent,
  note: noteTop,
} = useEconomyTop({
  of: () => `${props.game} ${category.value}`,
  ask: async () => deps.read(pathOf(0, dearest.value), EconomyAnswerSchema),
});

const perUnit = computed(() =>
  answer.value === null ? null : unitChaos(unit.value, answer.value),
);
// R25: the unit the table paints in; a pass with no such rate paints chaos.
const shownUnit = computed(() =>
  perUnit.value === null
    ? { name: 'c' as const, chaos: 1 }
    : { name: unit.value, chaos: perUnit.value },
);
const {
  track,
  range,
  onRange,
  cancel: cancelRange,
  clear: clearRange,
} = useEconomyRange({
  min,
  max,
  top,
  open: () => !topKnown.value,
  unitChaos: () => shownUnit.value.chaos,
});

const fail = (error: unknown): void => {
  failure.value = error instanceof Error ? error.message : String(error);
};

const pathOf = (offset: number, of = controls.value): string => {
  const query = economyRequest(of, offset, props.game);
  const pairs = Object.entries(query).map(([k, v]) => [k, String(v)]);
  return `/hub/data/economy/lines?${new URLSearchParams(pairs).toString()}`;
};

// One answer of the token it was asked under: a stale or post-unmount answer writes nothing (R20).
const settle = (
  r: HubRead<EconomyAnswer>,
  token: number,
  apply: (w: EconomyWalk, rows: readonly EconomyRow[]) => EconomyWalk,
): void => {
  if (unmounted.value || token !== walk.value.token) {
    return;
  }
  refused.value = r.kind === 'refused';
  if (r.kind !== 'ok') {
    failure.value = readErrorText(r);
    return;
  }
  failure.value = null;
  answer.value = r.value;
  now.value = nowMs();
  walk.value = apply(walk.value, r.value.rows);
  noteTop(walk.value.rows, {
    whole: seesDearest(controls.value, walk.value.rows.length),
  });
};

const ask = async (
  offset: number,
  apply: (w: EconomyWalk, rows: readonly EconomyRow[]) => EconomyWalk,
  kind: 'page' | 'poll',
): Promise<void> => {
  const token = walk.value.token;
  if (kind === 'page') {
    pageInFlight.value = true;
  }
  const r = await deps.read(pathOf(offset), EconomyAnswerSchema);
  if (kind === 'page' && token === walk.value.token) {
    pageInFlight.value = false;
    pageFailed.value = r.kind !== 'ok';
  }
  settle(r, token, apply);
};

const startWalk = (): void => {
  pageFailed.value = false;
  walk.value = resetWalk(walk.value);
  ask(0, (w, rows) => applyPage(w, rows, w.token), 'page').catch(fail);
};

// R21: the next page unless one is in flight or the walk is done.
const nextPage = (): void => {
  if (pageInFlight.value || walk.value.done || answer.value === null) {
    return;
  }
  ask(walk.value.offset, (w, rows) => applyPage(w, rows, w.token), 'page').catch(fail);
};

// R22: page 1 again, merged into the held walk; with none held, a walk, unless its first page is under way.
const pollPage = (): void => {
  if (walk.value.rows.length > 0) {
    ask(0, mergePollPage, 'poll').catch(fail);
  } else if (!pageInFlight.value) {
    startWalk();
  }
};
// The read that failed, again: the next page where it stopped, else what a poll asks.
const retry = (): void => {
  if (pageFailed.value && walk.value.rows.length > 0) {
    nextPage();
  } else {
    pollPage();
  }
};

// S31 R4: nothing of the old game stays, a floor still settling included; the toggle dropped its block and range from the address, and Back brings the other entry's own. Declared before the question's watch, so a switch walks once.
watch(
  () => props.game,
  () => {
    cancelRange();
    answer.value = null;
    failure.value = null;
  },
);
watch(
  // One string per question: a recomputed but equal query starts no walk.
  () => JSON.stringify([props.game, controls.value]),
  startWalk,
);

// R23: the same column flips, another starts asc for text and desc for numbers.
const onSort = (key: EconomySort): void => {
  if (key === sort.value) {
    dir.value = dir.value === 'asc' ? 'desc' : 'asc';
    return;
  }
  sort.value = key;
  dir.value = key === 'name' || key === 'category' ? 'asc' : 'desc';
};

const picked = computed({
  get: (): string => (category.value === '' ? ALL : category.value),
  set: (next: string) => {
    clearRange();
    category.value = next === ALL ? '' : next;
  },
});

const filtered = computed(
  () => category.value !== '' || q.value !== '' || min.value > 0 || max.value > 0,
);
// The search and the range first: the category is a place, dropped only when it is all there is to drop or no list is there to pick another.
const clearFilters = (): void => {
  const narrowed = q.value !== '' || min.value > 0 || max.value > 0;
  setSearch('');
  clearRange();
  if (!narrowed || rail.value.length <= 1) {
    picked.value = ALL;
  }
};

onMounted(startWalk);
usePoll(pollPage, POLL_MS);
useResync(pollPage);
onUnmounted(() => {
  unmounted.value = true;
});

const state = computed(() => answer.value?.state ?? null);
// Nothing is there to search, narrow or count: no stored pass, or no answer at all. A refused question keeps its filters in reach.
const bare = computed(() =>
  state.value === null
    ? failure.value !== null && !refused.value
    : state.value === 'no-pass' || state.value === 'no-league',
);
const rail = computed(() => railOf(answer.value?.categories ?? []));
const options = computed(() =>
  rail.value.map((e) => ({
    value: e.category,
    label: `${categoryLabel(e.category)} (${countText(e.lines)})`,
  })),
);
const shown = computed(() => shownRows(walk.value.rows, max.value === 0 ? null : max.value));
const reading = computed(
  () => pageInFlight.value || (max.value > 0 && !walk.value.done && failure.value === null),
);
// A cap can hide every loaded line while the lines under it are still on the next pages.
watch([pageInFlight, shown, failure], () => {
  if (max.value > 0 && shown.value.length < SCREENFUL && failure.value === null) {
    nextPage();
  }
});
const unitOff = (u: Poe2Unit): boolean =>
  answer.value !== null && unitChaos(u, answer.value) === null;
</script>

<template>
  <TooltipProvider>
    <div
      :class="[
        'grid w-full grid-cols-1 gap-4',
        rail.length > 1 ? 'xl:grid-cols-[14rem_minmax(0,1fr)]' : '',
      ]"
    >
      <!-- The list is as tall as the panel beside it and scrolls inside, whatever it holds. -->
      <div v-if="rail.length > 1" class="relative min-h-[calc(100dvh-10rem)] max-xl:hidden">
        <Rail v-bind="{ ariaLabel: 'categories' }" class="absolute inset-0 overflow-y-auto">
          <RailItem
            v-for="entry in rail"
            :key="entry.category"
            :active="entry.category === picked"
            @click="picked = entry.category"
          >
            <span
              class="size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: categoryHue(entry.category) }"
            ></span>
            <span class="min-w-0 flex-1 truncate text-left">{{
              categoryLabel(entry.category)
            }}</span>
            <span class="tabular-nums text-ew-2">{{ countText(entry.lines) }}</span>
          </RailItem>
        </Rail>
      </div>
      <Panel title="Economy" class="min-w-0">
        <template #actions>
          <ToggleGroup v-model="unitPick" v-bind="{ ariaLabel: 'unit' }">
            <template v-for="u in units" :key="u">
              <Tooltip v-if="unitOff(u)">
                <TooltipTrigger as-child>
                  <span tabindex="0">
                    <ToggleGroupItem :value="u" v-bind="{ disabled: true }">{{
                      u
                    }}</ToggleGroupItem>
                  </span>
                </TooltipTrigger>
                <TooltipContent>the stored pass carries no {{ u }} rate</TooltipContent>
              </Tooltip>
              <ToggleGroupItem v-else :value="u">{{ u }}</ToggleGroupItem>
            </template>
          </ToggleGroup>
        </template>
        <div v-if="!bare" class="mb-2 flex flex-wrap items-center gap-3 text-ew-fs-2">
          <div v-if="rail.length > 1" class="w-44 xl:hidden">
            <Select v-model="picked" :options="options" v-bind="{ ariaLabel: 'category' }" />
          </div>
          <SearchField
            v-model="typed"
            class="w-44"
            placeholder="search by name"
            :maxlength="Q_MAX"
            v-bind="{ ariaLabel: 'search' }"
          />
          <!-- The kit's range on one line: its name, the track, the two fields. -->
          <div
            v-if="state === 'ready' && (topCurrent || failure === null)"
            class="max-w-[34rem] min-w-72 flex-1 [&_input]:w-24 [&>div]:flex-row [&>div]:items-center [&>div]:gap-3 [&>div>div:first-of-type]:flex-1 [&>div>span]:whitespace-nowrap"
          >
            <RangeSlider
              :model-value="range"
              :min="0"
              :max="track.max"
              :step="track.step"
              :open="!topKnown"
              :label="`price, ${shownUnit.name}`"
              @update:model-value="onRange"
            />
          </div>
        </div>
        <EconomyFacts
          v-if="!bare"
          :game="props.game"
          :answer="answer"
          :loaded="walk.rows.length"
          :matching="max > 0 ? shown.length : null"
          :done="walk.done"
          :ended-early="walk.endedEarly"
          :now-ms="now"
        />
        <ReadFailed
          v-if="failure !== null"
          :reason="failure"
          :busy="pageInFlight"
          class="mb-3"
          @retry="retry"
        />
        <Button
          v-if="refused && answer === null && filtered"
          variant="outline"
          @click="clearFilters"
          >Clear filters</Button
        >
        <ReadPending v-if="state === null && failure === null" />
        <NoLeague v-else-if="state === 'no-league'" :game="props.game" />
        <EconomyNoPass
          v-else-if="state === 'no-pass'"
          :game="props.game"
          :league="answer?.league ?? ''"
        />
        <Banner v-else-if="state === 'unreadable'" kind="warn" :text="unreadableLine(props.game)" />
        <EconomyTable
          v-else-if="state === 'ready' && (failure === null || shown.length > 0)"
          :rows="shown"
          :stalled="failure !== null"
          :sort-key="sort"
          :sort-dir="dir"
          :unit="shownUnit.name"
          :unit-chaos="shownUnit.chaos"
          @sort="onSort"
          @near-end="nextPage"
        >
          <template #empty>
            <ReadPending v-if="reading" />
            <template v-else>
              <span>no lines match this filter</span>
              <Button v-if="filtered" variant="outline" @click="clearFilters">Clear filters</Button>
            </template>
          </template>
        </EconomyTable>
      </Panel>
    </div>
  </TooltipProvider>
</template>
