<script setup lang="ts">
// ReadFailed (S14 HS5, R31): the one block of a failed read, in the shell and in every screen: what happened, what to do, Retry. It stands in place of the data, so no empty-state text goes beside it.
import { Button } from '@exile-workbench/ui/components/button';
import { computed } from 'vue';
import { DOWN_TEXT } from './api.ts';

const props = defineProps<{
  /** The failed read in words: `readErrorText(answer)`. */
  reason: string;
  /** True while a retry is under way. */
  busy?: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();

const text = computed(() =>
  props.reason === DOWN_TEXT
    ? {
        title: 'The daemon does not answer',
        help: 'Start the overlay if it is closed, then retry.',
      }
    : { title: 'The daemon could not answer', help: props.reason },
);
</script>

<template>
  <div
    role="alert"
    class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-ew-neg/40 bg-ew-panel px-4 py-3 text-ew-fs-2"
  >
    <div class="min-w-0 flex-1">
      <p class="font-medium text-ew-neg">{{ text.title }}</p>
      <p class="text-ew-2">{{ text.help }}</p>
    </div>
    <Button variant="outline" :busy="props.busy === true" @click="emit('retry')">
      {{ props.busy === true ? 'Retrying' : 'Retry' }}
    </Button>
  </div>
</template>
