<script setup lang="ts">
// The Economy panel's one line of facts (S15c R26, R27): the lines loaded or matching the price cap, the rates, the age of the prices, and that the list ended early.
import type { EconomyAnswer, HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@exile-workbench/ui/components/tooltip';
import { computed } from 'vue';
import { fmtAgo, fmtDateTime, hasTime } from '../../shell/time.ts';
import { countText, MISSING } from '../shared/text.ts';
import { rateLine } from './economy-format.ts';

const props = defineProps<{
  game: HubGame;
  answer: EconomyAnswer | null;
  loaded: number;
  /** The loaded lines under the price cap, null with no cap. */
  matching: number | null;
  done: boolean;
  endedEarly: boolean;
  nowMs: number;
}>();

const ready = computed(() => props.answer?.state === 'ready');
const counted = computed(() => {
  const matched = countText(props.answer?.matched ?? 0);
  if (props.matching === null) {
    return `${countText(props.loaded)} of ${matched} lines loaded`;
  }
  return props.done
    ? `${countText(props.matching)} of ${matched} lines match`
    : `${countText(props.matching)} lines match so far, ${countText(props.loaded)} of ${matched} read`;
});
const rate = computed(() => (props.answer === null ? null : rateLine(props.answer)));
const passTip = computed(() => {
  const pass = props.answer?.pass ?? null;
  return pass === null || !hasTime(pass.downloadedMs)
    ? null
    : `the poe.ninja pass was downloaded ${fmtDateTime(pass.downloadedMs)}`;
});
const age = computed(() => {
  const pass = props.answer?.pass ?? null;
  // A zero download time is no time, never an age since 1970.
  return pass !== null && hasTime(pass.downloadedMs)
    ? fmtAgo(pass.downloadedMs, props.nowMs)
    : MISSING;
});
</script>

<template>
  <div
    class="mb-2 flex min-h-5 flex-wrap items-center gap-x-5 gap-y-1 text-ew-fs-2 tabular-nums text-ew-2"
  >
    <span v-if="ready && (props.loaded > 0 || props.done)">{{ counted }}</span>
    <span v-if="rate !== null">{{ rate }}</span>
    <span v-if="props.answer !== null" class="inline-flex items-center gap-1"
      >prices
      <Tooltip v-if="passTip !== null">
        <TooltipTrigger as-child>
          <span tabindex="0" class="pass-age" :aria-label="passTip">{{ age }}</span>
        </TooltipTrigger>
        <TooltipContent>{{ passTip }}</TooltipContent>
      </Tooltip>
      <span v-else>{{ age }}</span>
    </span>
    <span v-if="props.game === 'poe1' && ready">PoE1 lines carry no listing count</span>
    <Tooltip v-if="props.endedEarly">
      <TooltipTrigger as-child>
        <span tabindex="0"><Badge variant="warn">list ended early</Badge></span>
      </TooltipTrigger>
      <TooltipContent
        >the daemon sent a page this table already holds, so the reading stopped</TooltipContent
      >
    </Tooltip>
  </div>
</template>
