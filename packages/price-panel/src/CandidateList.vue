<script setup lang="ts">
// The uniques an unidentified copy can be (S6 R30, R49): a button for each with poe.ninja's price of it, a press picks it.
import type { ShownUnit } from '@exile-workbench/contracts';
import { buttonVariants, cn } from '@exile-workbench/ui/recipes';
import { candidatesOf } from './view/candidates.ts';

defineProps<{
  answer: Parameters<typeof candidatesOf>[0];
  unitName: (unit: ShownUnit) => string;
}>();
const emit = defineEmits<{ pick: [name: string] }>();

// A name with its price can be wider than the quick widget: the price then takes a second line of its button.
const BUTTON = cn(
  buttonVariants({ variant: 'outline', size: 'default' }),
  'ew-candidate h-auto min-h-7 max-w-full flex-wrap justify-start gap-y-0 whitespace-normal py-0.5 text-left',
);
</script>

<template>
  <div>
    <ul class="ew-candidates m-0 flex list-none flex-wrap gap-1 p-0">
      <li v-for="{ name, price } in candidatesOf(answer, unitName)" :key="name" class="max-w-full">
        <button :class="BUTTON" @click="emit('pick', name)">
          {{ name }}
          <span
            v-if="price !== null"
            class="ew-candidate-price whitespace-nowrap font-normal tabular-nums text-muted-foreground"
            >{{ price }}</span
          >
        </button>
      </li>
    </ul>
    <p
      v-if="(answer?.candidatePrices ?? []).length > 0"
      class="ew-candidates-source m-0 mt-1 text-xs text-muted-foreground"
    >
      poe.ninja prices, once identified
    </p>
  </div>
</template>
