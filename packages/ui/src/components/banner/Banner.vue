<script setup lang="ts">
// Banner (S14 HS6, R34): one line of state, a link to its fix in the slot, role status for info and alert for warn and error.
import { computed } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{ kind: 'info' | 'warn' | 'error'; text: string }>();

const TONE = {
  info: 'border-ew-border text-ew-2',
  warn: 'border-ew-warn/40 text-ew-warn',
  error: 'border-ew-neg/40 text-ew-neg',
} as const;

const role = computed(() => (props.kind === 'info' ? 'status' : 'alert'));
</script>

<template>
  <p
    :role="role"
    :class="cn('rounded-md border bg-ew-panel px-3 py-2 text-ew-fs-2', TONE[props.kind])"
  >
    {{ props.text }}<slot />
  </p>
</template>
