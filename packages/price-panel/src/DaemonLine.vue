<script setup lang="ts">
// The details' daemon line (S16 R34, amended 09.12.2026): red for a fault, calm for a daemon start to wait out. Its words
// come from panel-state: main's sentence for a fault, main's typed state for a start, never the start's sentence.
import { computed } from 'vue';
import { downLineOf } from './panel-state.ts';
import type { DoorOutcome } from './price-door.ts';

const props = defineProps<{ readonly outcome: DoorOutcome }>();
const line = computed(() => downLineOf(props.outcome.view, props.outcome.reply));
</script>

<template>
  <p v-if="line?.kind === 'fault'" class="ew-fault m-0 text-ew-neg">{{ line.text }}</p>
  <!-- W5: the cause (exit code, the log's last line) apart from the sentence, muted, selectable to copy. -->
  <p
    v-if="line?.kind === 'fault' && line.detail !== null"
    class="ew-detail m-0 max-h-[25vh] select-text overflow-y-auto text-xs text-muted-foreground"
  >
    {{ line.detail }}
  </p>
  <p v-else-if="line?.kind === 'starting'" class="ew-starting m-0 text-muted-foreground">
    {{ line.text }}
  </p>
</template>
