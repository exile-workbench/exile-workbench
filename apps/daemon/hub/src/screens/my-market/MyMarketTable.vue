<script setup lang="ts">
// The My market table: windowed rows at 40 px. Every column but Listed fits a 1024 px window, so Next cut and Target and their copy buttons never hide behind a sideways scroll.
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@exile-workbench/ui/components/hover-card';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { Tooltip, TooltipContent, TooltipTrigger } from '@exile-workbench/ui/components/tooltip';
import { headGutter, WindowedRows } from '@exile-workbench/ui/components/windowed-rows';
import { useTemplateRef } from 'vue';
import { useBoxHeight } from '../shared/box-height.ts';
import CopyButton from '../shared/CopyButton.vue';
import StateChip from '../shared/StateChip.vue';
import {
  askCell,
  changeCell,
  cutCell,
  listedCell,
  priceCell,
  targetCell,
  verdictCell,
  type Ink,
  type MarketRow,
  type SortDir,
  type SortKey,
} from '@exile-workbench/contracts/my-market-view';

const props = defineProps<{
  rows: readonly MarketRow[];
  nowMs: number;
  sortKey: SortKey;
  sortDir: SortDir;
}>();
const emit = defineEmits<{ sort: [key: SortKey] }>();

const ROW_PX = 40;
// Under 1280 px the listing's age is in the item's card.
const WIDE_ONLY = 'max-xl:hidden';
const COLUMNS = [
  { key: 'item', label: 'Item', align: 'left', look: '' },
  { key: 'ask', label: 'Ask', align: 'right', look: '' },
  { key: 'price', label: 'Price, band', align: 'right', look: '' },
  { key: 'change', label: 'Change', align: 'right', look: '' },
  { key: 'verdict', label: 'Verdict', align: 'left', look: 'pl-2' },
  { key: 'listed', label: 'Listed', align: 'right', look: WIDE_ONLY },
  { key: 'cut', label: 'Next cut', align: 'right', look: '' },
  { key: 'target', label: 'Target', align: 'right', look: '' },
] as const;
const GRID =
  'grid grid-cols-[minmax(7rem,3fr)_4rem_5.5rem_4.5rem_minmax(6rem,2fr)_8rem_6rem] gap-2 px-2 xl:grid-cols-[minmax(9rem,3fr)_5.5rem_7rem_5.5rem_minmax(7rem,2fr)_5.5rem_9.5rem_6.5rem] xl:gap-3';
const INK: Readonly<Record<Exclude<Ink, null>, string>> = {
  pos: 'text-ew-pos',
  neg: 'text-ew-neg',
  warn: 'text-ew-warn',
  dim: 'text-ew-2',
} as const;

const bodyPx = useBoxHeight(useTemplateRef<HTMLElement>('body'), () => props.rows.length * ROW_PX);
const inkClass = (ink: Ink): string => (ink === null ? '' : INK[ink]);
</script>

<template>
  <div role="table" aria-label="my listings" class="w-full overflow-x-auto text-ew-fs-2">
    <div class="min-w-fit">
      <div
        role="row"
        :class="[
          GRID,
          'h-8 items-center border-b border-ew-border',
          headGutter(props.rows.length, ROW_PX, bodyPx),
        ]"
      >
        <TableHead
          v-for="col in COLUMNS"
          :key="col.key"
          as="div"
          :align="col.align"
          :sort="col.key === props.sortKey ? props.sortDir : 'none'"
          :class="col.look"
          @sort="emit('sort', col.key)"
          >{{ col.label }}</TableHead
        >
      </div>
      <div v-show="props.rows.length > 0" ref="body">
        <WindowedRows :items="props.rows" :row-height="ROW_PX" :height="bodyPx">
          <template #row="{ item: r }">
            <div
              role="row"
              :class="[GRID, 'h-full w-full items-center border-b border-ew-border tabular-nums']"
            >
              <HoverCard>
                <HoverCardTrigger>
                  <span role="cell" tabindex="0" class="min-w-0 truncate">
                    <span class="text-ew-text">{{ r.label }}</span>
                    <span v-if="r.sub !== null" class="ml-2 text-ew-2">{{ r.sub }}</span>
                  </span>
                </HoverCardTrigger>
                <HoverCardContent>
                  <p class="font-medium">{{ r.label }}</p>
                  <p v-if="r.sub !== null" class="text-ew-2">{{ r.sub }}</p>
                  <p class="mb-1 text-ew-2">listed {{ listedCell(r, props.nowMs).text }}</p>
                  <p v-if="r.mods.length === 0" class="text-ew-2">no mods read</p>
                  <p v-for="mod in r.mods" :key="mod" class="text-ew-2">{{ mod }}</p>
                </HoverCardContent>
              </HoverCard>
              <span role="cell" class="text-right whitespace-nowrap">{{ askCell(r).text }}</span>
              <Tooltip>
                <TooltipTrigger as-child>
                  <span role="cell" tabindex="0" class="text-right leading-tight whitespace-nowrap"
                    ><span class="block">{{ priceCell(r, props.nowMs).text }}</span
                    ><span
                      v-if="priceCell(r, props.nowMs).band !== null"
                      class="block text-ew-fs-1 text-ew-2"
                      >{{ priceCell(r, props.nowMs).band }}</span
                    ></span
                  >
                </TooltipTrigger>
                <TooltipContent class="whitespace-pre-line">{{
                  priceCell(r, props.nowMs).tip
                }}</TooltipContent>
              </Tooltip>
              <span
                role="cell"
                :class="['text-right whitespace-nowrap', inkClass(changeCell(r).ink)]"
                >{{ changeCell(r).text }}</span
              >
              <span role="cell" class="min-w-0 pl-2">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <StateChip
                      v-if="verdictCell(r).badge !== null"
                      v-bind="{ tabindex: 0 }"
                      :variant="verdictCell(r).badge ?? 'muted'"
                      >{{ verdictCell(r).text }}</StateChip
                    >
                    <span v-else tabindex="0" class="line-clamp-2 leading-tight text-ew-2">{{
                      verdictCell(r).text
                    }}</span>
                  </TooltipTrigger>
                  <TooltipContent>{{ verdictCell(r).tip }}</TooltipContent>
                </Tooltip>
              </span>
              <Tooltip>
                <TooltipTrigger as-child>
                  <span
                    role="cell"
                    tabindex="0"
                    :class="['text-right whitespace-nowrap text-ew-2', WIDE_ONLY]"
                    >{{ listedCell(r, props.nowMs).text }}</span
                  >
                </TooltipTrigger>
                <TooltipContent>{{ listedCell(r, props.nowMs).tip }}</TooltipContent>
              </Tooltip>
              <span
                role="cell"
                :class="[
                  'flex items-center justify-end gap-1 whitespace-nowrap',
                  inkClass(cutCell(r).ink),
                ]"
              >
                <span v-if="cutCell(r).lead !== null" class="mr-1 text-ew-fs-1">{{
                  cutCell(r).lead
                }}</span>
                <Tooltip v-if="cutCell(r).tip !== null">
                  <TooltipTrigger as-child>
                    <span tabindex="0">{{ cutCell(r).text }}</span>
                  </TooltipTrigger>
                  <TooltipContent>{{ cutCell(r).tip }}</TooltipContent>
                </Tooltip>
                <span v-else>{{ cutCell(r).text }}</span>
                <CopyButton
                  v-if="cutCell(r).copy !== null"
                  :text="cutCell(r).copy ?? ''"
                  label="copy the cut amount"
                />
              </span>
              <span role="cell" class="flex items-center justify-end gap-1 whitespace-nowrap">
                {{ targetCell(r).text }}
                <CopyButton
                  v-if="targetCell(r).copy !== null"
                  :text="targetCell(r).copy ?? ''"
                  label="copy the target"
                />
              </span>
            </div>
          </template>
        </WindowedRows>
      </div>
      <div v-if="props.rows.length === 0" class="flex items-center gap-3 px-2 py-3 text-ew-2">
        <slot name="empty">no listing in this group</slot>
      </div>
    </div>
  </div>
</template>
