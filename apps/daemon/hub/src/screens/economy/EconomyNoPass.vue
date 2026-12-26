<script setup lang="ts">
// No stored pass (S15c R28): what is missing, and whether the price job is off or when it runs next.
import type { HubGame } from '@exile-workbench/contracts';
import { computed } from 'vue';
import { fmtIn } from '../../shell/time.ts';
import { useStatusRead } from '../shared/status-read.ts';
import { jobWords } from '../shared/job-words.ts';
import WatchOff from '../shared/WatchOff.vue';

const props = defineProps<{ game: HubGame; league: string }>();

const POLL_MS = 60_000;
const JOB = 'ninja';

const { last } = useStatusRead(POLL_MS);
const job = computed(() =>
  last.value?.status.workers.find((w) => w.name === `${JOB}-${props.game}`),
);
const nextRun = computed(() => {
  const at = job.value?.nextTick ?? null;
  const on = `${jobWords(JOB)} is on`;
  return at === null || last.value === null
    ? `${on}.`
    : `${on} and runs next ${fmtIn(at, last.value.readAt)}.`;
});
</script>

<template>
  <div class="flex flex-col gap-1 text-ew-fs-2 text-ew-2">
    <p>no poe.ninja pass is stored for {{ props.league }} yet</p>
    <p v-if="job?.enabled === true">{{ nextRun }}</p>
    <WatchOff v-else-if="last !== null" :jobs="[JOB]" :game="props.game" />
  </div>
</template>
