<script setup lang="ts">
// The Logs screen (S15a R2, R3, R18): the day list at mount, the lines on every filter change and, while follow is on, every 5000 ms; contains applied 300 ms after the last keystroke, a reqId token drills at once.
import {
  LogDaysAnswerSchema,
  LogsAnswerSchema,
  type HubGame,
  type LogsAnswer,
} from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { SearchField } from '@exile-workbench/ui/components/search-field';
import { Select } from '@exile-workbench/ui/components/select';
import { Switch } from '@exile-workbench/ui/components/switch';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useHubDeps } from '../../shell/deps.ts';
import StateChip from '../shared/StateChip.vue';
import { usePoll } from '../../shell/poll.ts';
import { oneOf, useQueryState } from '../../shell/query-state.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { fmtClock } from '../../shell/time.ts';
import RowStops from '../shared/RowStops.vue';
import { useBoxHeight } from '../shared/box-height.ts';
import { searchText, useSettledText } from '../shared/settled-text.ts';
import { countText } from '../shared/text.ts';
import { dayLabel, LEVEL_PICKS, logNotes, logRows } from './logs-view.ts';

defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 5000;
const N = 500;
// One row: closer to the end than this is at it.
const END_PX = 32;
// The route's own cap (S15a R11).
const CONTAINS_MAX = 200;

const deps = useHubDeps();
const days = ref<readonly string[]>([]);
// The picked day while the list has it, else the newest: the address never names the newest, so tomorrow opens on tomorrow.
const pickedDay = useQueryState('day', '', (t) => t);
const day = computed({
  get: () => days.value.find((d) => d === pickedDay.value) ?? days.value[0] ?? '',
  set: (next: string) => {
    pickedDay.value = next === days.value[0] ? '' : next;
  },
});
const level = useQueryState<string>('level', 'info', oneOf(LEVEL_PICKS));
const contains = useQueryState('contains', '', searchText(CONTAINS_MAX));
const { typed, set: drill } = useSettledText({ filter: contains });
const follow = ref(false);
const last = ref<{ answer: LogsAnswer; readAt: number } | null>(null);
const failure = ref<string | null>(null);
const busy = ref(false);
const again = ref(false);
const box = useTemplateRef<HTMLElement>('box');
const boxPx = useBoxHeight(box, () => Number.POSITIVE_INFINITY);

const fail = (error: unknown): void => {
  failure.value = error instanceof Error ? error.message : String(error);
};

const linesPath = (): string => {
  const q = new URLSearchParams();
  if (day.value !== '') {
    q.set('day', day.value);
  }
  q.set('level', level.value);
  if (contains.value !== '') {
    q.set('contains', contains.value);
  }
  q.set('n', String(N));
  return `/hub/data/logs/lines?${q.toString()}`;
};

// One read at a time: a change during a read reads once more when it ends.
const readLines = async (): Promise<void> => {
  if (busy.value) {
    again.value = true;
    return;
  }
  busy.value = true;
  try {
    const r = await deps.read(linesPath(), LogsAnswerSchema);
    if (r.kind === 'ok') {
      // eslint-disable-next-line no-restricted-properties -- the answer's read time (R4); HUB_DEPS has no clock (D-S15a-X1), the screen tests fake it
      last.value = { answer: r.value, readAt: Date.now() };
      failure.value = null;
    } else {
      failure.value = readErrorText(r);
    }
  } finally {
    busy.value = false;
  }
  if (again.value) {
    again.value = false;
    await readLines();
  }
};

const startLines = (): void => {
  readLines().catch(fail);
};

// The day list: a day that came with it reads its lines through the filter watch, no day reads at once.
const readDays = async (): Promise<void> => {
  const r = await deps.read('/hub/data/logs/days', LogDaysAnswerSchema);
  if (r.kind !== 'ok') {
    failure.value = readErrorText(r);
    startLines();
    return;
  }
  const before = day.value;
  days.value = r.value.days;
  if (day.value === before) {
    startLines();
  }
};

watch([day, level, contains], startLines);

const toEnd = (): void => {
  if (box.value !== null) {
    box.value.scrollTop = box.value.scrollHeight;
  }
};
// Follow keeps the end in view for a reader who is at it; one who scrolled up keeps the place.
const atEnd = ref(true);
watch(last, () => {
  const el = box.value;
  atEnd.value = el === null || el.scrollHeight - el.scrollTop - el.clientHeight <= END_PX;
});
watch(
  last,
  () => {
    if (follow.value && atEnd.value) {
      toEnd();
    }
  },
  { flush: 'post' },
);
watch(follow, (on) => {
  if (on) {
    toEnd();
  }
});

const start = (): void => {
  readDays().catch(fail);
};
onMounted(start);
usePoll(() => {
  if (follow.value) {
    startLines();
  }
}, POLL_MS);

const dayOptions = computed(() => days.value.map((d) => ({ value: d, label: dayLabel(d) })));
const rows = computed(() => (last.value === null ? [] : logRows(last.value.answer)));
const notes = computed(() => (last.value === null ? [] : logNotes(last.value.answer)));
const asOf = computed(() =>
  failure.value !== null && last.value !== null ? `as of ${fmtClock(last.value.readAt)}` : null,
);
</script>

<template>
  <TooltipProvider>
    <Panel title="Logs" class="w-full">
      <template #actions>
        <Badge v-if="asOf !== null" variant="warn">{{ asOf }}</Badge>
        <span class="tabular-nums text-ew-fs-2 text-ew-2">{{ countText(rows.length) }} lines</span>
      </template>
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-2">
          <Select
            v-model="day"
            :options="dayOptions"
            v-bind="{ ariaLabel: 'day' }"
            placeholder="no days"
            class="w-36"
          />
          <span class="text-ew-fs-1 text-ew-2">UTC day</span>
        </div>
        <ToggleGroup v-model="level" v-bind="{ ariaLabel: 'level' }">
          <Tooltip v-for="pick in LEVEL_PICKS" :key="pick">
            <TooltipTrigger as-child>
              <ToggleGroupItem :value="pick">{{ pick }}</ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>{{ pick }} and worse</TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <SearchField
          v-model="typed"
          placeholder="contains…"
          :maxlength="CONTAINS_MAX"
          v-bind="{ ariaLabel: 'contains' }"
        />
        <label class="flex items-center gap-2 text-ew-fs-2 text-ew-2">
          <Switch v-model="follow" v-bind="{ ariaLabel: 'follow' }" />
          follow
        </label>
      </div>
      <ReadFailed
        v-if="failure !== null"
        :reason="failure"
        :busy="busy"
        class="mb-3"
        @retry="start"
      />
      <ReadPending v-if="last === null && failure === null" />
      <p v-for="note in notes" :key="note.text" class="mb-2 text-ew-fs-2">
        <StateChip :variant="note.variant">{{ note.text }}</StateChip>
      </p>
      <div ref="box" class="overflow-auto" :style="{ maxHeight: `${boxPx}px` }">
        <p
          v-if="last !== null && failure === null && rows.length === 0"
          class="text-ew-fs-2 text-ew-2"
        >
          no lines
        </p>
        <RowStops v-if="rows.length > 0"
          ><table class="w-full table-fixed text-ew-fs-2">
            <thead>
              <tr class="h-8 border-b border-ew-border text-left text-ew-2">
                <TableHead class="w-16">Time</TableHead>
                <TableHead class="w-20">Level</TableHead>
                <TableHead class="w-36">Module</TableHead>
                <TableHead>Text</TableHead>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.key" class="ew-stops h-8 border-b border-ew-border">
                <td class="tabular-nums text-ew-2">{{ row.clock }}</td>
                <td>
                  <StateChip :variant="row.tone">{{ row.level }}</StateChip>
                </td>
                <td class="truncate text-ew-2">{{ row.module }}</td>
                <td class="min-w-0">
                  <div class="flex min-w-0 items-center gap-2">
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <span tabindex="0" class="min-w-0 flex-1 truncate">
                          <span class="text-ew-text">{{ row.msg }}</span>
                          <span v-if="row.rest !== ''" class="ml-2 font-mono text-ew-2">{{
                            row.rest
                          }}</span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{{ row.text }}</TooltipContent>
                    </Tooltip>
                    <button
                      v-for="id in row.reqIds"
                      :key="id"
                      type="button"
                      class="shrink-0 rounded-sm px-1 font-mono text-ew-fs-1 text-ew-accent hover:bg-ew-hover"
                      @click="drill(id)"
                    >
                      reqId={{ id }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table></RowStops
        >
      </div>
    </Panel>
  </TooltipProvider>
</template>
