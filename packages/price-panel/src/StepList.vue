<script setup lang="ts">
// The search steps under the price (S21 R27), closed by default: what each search asked, found and said, and what the
// whole check paid (S20 R25). A new answer closes them.
import type { PriceStep, Spend } from '@exile-workbench/contracts';
import { badgeVariants, buttonVariants, cn } from '@exile-workbench/ui/recipes';
import { computed, ref, watch } from 'vue';
import { spendText, stepRowsOf, stepsToggleText } from './view/steps.ts';

const props = defineProps<{ steps: readonly PriceStep[]; spend: Spend }>();

const open = ref(false);
const stepRows = computed(() => stepRowsOf(props.steps));
watch(
  () => props.steps,
  () => {
    open.value = false;
  },
);
</script>

<template>
  <div class="ew-steps flex flex-col gap-1 text-xs">
    <button
      :class="
        cn(buttonVariants({ variant: 'ghost', size: 'default' }), 'ew-steps-toggle self-start')
      "
      :aria-expanded="open"
      @click="open = !open"
    >
      <i :class="open ? 'fas fa-chevron-up' : 'fas fa-chevron-down'" aria-hidden="true"></i
      >{{ stepsToggleText(steps) }}
    </button>
    <div v-if="open" class="flex max-h-[25vh] flex-col gap-1 overflow-y-auto">
      <div
        v-for="row in stepRows"
        :key="row.n"
        class="ew-step flex flex-wrap items-center gap-1.5 tabular-nums"
      >
        <span class="text-muted-foreground">{{ row.n }}</span>
        <span>{{ row.kind }}</span>
        <span v-if="row.dropped !== null">{{ row.dropped }}</span>
        <span v-if="row.total !== null">{{ row.total }}</span>
        <span v-if="row.verdict !== null" :class="badgeVariants({ variant: 'muted' })">{{
          row.verdict
        }}</span>
      </div>
      <p class="ew-spend m-0 text-muted-foreground">
        {{ spendText(spend) }}
      </p>
    </div>
  </div>
</template>
