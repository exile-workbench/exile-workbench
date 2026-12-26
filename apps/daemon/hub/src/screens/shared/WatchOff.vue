<script setup lang="ts">
// WatchOff (S15b R18, R21, S31 R8, amended 20.12.2026): the jobs a screen lives on that are off, what each stops, and the link to the Jobs switch. A quiet line, never a chip that looks like a button.
import type { HubGame } from '@exile-workbench/contracts';
import { turnOnText, watchOffLine } from '@exile-workbench/contracts/watch-off';
import { hashOf } from '../../shell/route.ts';

const props = defineProps<{ jobs: readonly string[]; game: HubGame }>();
</script>

<template>
  <p v-if="props.jobs.length > 0" class="flex flex-wrap gap-x-3 gap-y-1 text-ew-fs-2 text-ew-2">
    <span v-for="job in props.jobs" :key="job">{{ watchOffLine(job) }}</span>
    <a
      :href="hashOf('run', 'jobs', {}, props.game)"
      class="rounded-sm text-ew-accent underline-offset-2 hover:underline"
      >{{ turnOnText(props.jobs) }}</a
    >
  </p>
</template>
