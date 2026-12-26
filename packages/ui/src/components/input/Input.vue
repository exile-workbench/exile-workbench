<script setup lang="ts">
// The text field (S14 HS6): shadcn-vue's input, 32 px, on the control fill with the input border.
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{
  name?: string;
  type?: 'text' | 'search' | 'number';
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  class?: HTMLAttributes['class'];
}>();
const model = defineModel<string>({ default: '' });
</script>

<template>
  <input
    :id="props.id"
    v-model="model"
    :name="props.name"
    :type="props.type ?? 'text'"
    :placeholder="props.placeholder"
    :aria-label="props.ariaLabel"
    :disabled="props.disabled"
    :class="
      cn(
        'h-8 w-full min-w-0 rounded-md border border-ew-border-int bg-ew-control px-3 text-ew-fs-2 text-ew-text placeholder:text-ew-3 disabled:cursor-not-allowed disabled:text-ew-3',
        props.class,
      )
    "
  />
</template>
