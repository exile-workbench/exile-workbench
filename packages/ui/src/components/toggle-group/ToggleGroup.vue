<script setup lang="ts">
// The segmented control (S14 HS6) on Reka's ToggleGroup: a group of buttons, the picked one
// aria-pressed=true, arrow keys moving between them. It always has a pick: a press on the picked
// segment (Reka's toggle-off, an empty value) is not passed on.
import { ToggleGroupRoot, type AcceptableValue } from 'reka-ui';
import { computed, type HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{ ariaLabel?: string; class?: HTMLAttributes['class'] }>();
const model = defineModel<string>({ required: true });

const attrs = computed(() =>
  props.ariaLabel === undefined ? {} : { 'aria-label': props.ariaLabel },
);

const pick = (value: AcceptableValue | AcceptableValue[]): void => {
  if (typeof value === 'string' && value !== '') {
    model.value = value;
  }
};
</script>

<template>
  <ToggleGroupRoot
    type="single"
    :model-value="model"
    v-bind="attrs"
    :class="cn('inline-flex h-7 items-center gap-0.5 rounded-md bg-ew-control p-0.5', props.class)"
    @update:model-value="pick"
  >
    <slot />
  </ToggleGroupRoot>
</template>
