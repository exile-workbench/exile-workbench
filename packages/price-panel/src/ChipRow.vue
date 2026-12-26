<script setup lang="ts">
// A run of chips (S21 R22), one per fact the view model names. S20 R24: a chip with no border starts where the lines under it do.
import { badgeVariants, cn } from '@exile-workbench/ui/recipes';
import type { Chip } from './view/chips.ts';

defineProps<{ chips: readonly Chip[] }>();

const chipClass = (tone: Chip['tone']): string =>
  cn(badgeVariants({ variant: tone }), tone === 'muted' && 'mr-1.5 border-0 px-0');
</script>

<template>
  <span
    v-for="chip in chips"
    :key="chip.id"
    :class="[chipClass(chip.tone), chip.cls]"
    v-bind="chip.title === null ? {} : { title: chip.title }"
  >
    {{ chip.text }}
  </span>
</template>
