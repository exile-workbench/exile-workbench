<script setup lang="ts">
// The price's rows: the headline with the smaller units in brackets, a stack's price of one, the
// copy mark (the slot) and the band, whose low is the ask for somebody who can wait where it lies over the
// price. Every amount is a button that emits `copy` with its unit.
import type { ShownUnit } from '@exile-workbench/contracts';
import { cn } from '@exile-workbench/ui/recipes';
import { computed } from 'vue';
import { AMOUNT, COPY_TITLE } from './amount-recipe.ts';
import { bracketsOf, type CardMoney } from './view/money.ts';

// `stackSize`: null for a single item.
const props = defineProps<{
  money: CardMoney;
  stackSize: number | null;
  atLeast: boolean;
  unitName: (unit: ShownUnit) => string;
}>();
const emit = defineEmits<{ copy: [amount: number, unit: ShownUnit] }>();

/** A price in a smaller unit, whole on its line. */
const BRACKET = `ew-amount whitespace-nowrap text-muted-foreground tabular-nums ${AMOUNT}`;

/** Said on the words after the low. */
const WAITS_TITLE =
  'the main price is what it likely sells at; ask this one when you are in no hurry';

const isRange = computed(() => props.money.band?.low !== props.money.band?.high);
/** A band of one number says the headline again, unless it lies over it: it is not drawn. */
const band = computed(() => {
  const range = props.money.band;
  return range?.waits === true || isRange.value ? range : null;
});
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-baseline gap-2">
      <div class="ew-shown flex flex-wrap items-baseline gap-1">
        <span v-if="atLeast" class="ew-floor text-base text-ew-warn">{{ `at least ` }}</span>
        <button
          :class="
            cn(
              'ew-amount ew-headline ew-price shrink-0 whitespace-nowrap text-4xl font-bold tabular-nums',
              AMOUNT,
              'underline-offset-8',
            )
          "
          :title="COPY_TITLE"
          @click="emit('copy', money.headline.amount, money.headline.unit)"
        >
          {{ money.headline.amount }}
        </button>
        <!-- The leading space keeps the text "40 exalted" (copy, screen readers); the gap spaces it on screen. -->
        <span class="ew-unit text-base text-muted-foreground">{{
          ` ${unitName(money.headline.unit)}`
        }}</span>
        <span v-if="money.headline.others.length > 0" class="flex flex-wrap gap-x-1">
          <button
            v-for="other in bracketsOf(money.headline.others, unitName)"
            :key="other.unit"
            :class="['ew-alt', BRACKET]"
            :title="COPY_TITLE"
            @click="emit('copy', other.amount, other.unit)"
          >
            {{ other.text }}
          </button>
        </span>
      </div>
      <span
        v-if="money.each !== null"
        class="ew-each flex flex-wrap items-baseline gap-x-1 tabular-nums"
      >
        <span v-if="money.each.under" class="text-muted-foreground">{{ `under ` }}</span>
        <button
          :class="['ew-amount ew-each-amount', AMOUNT]"
          :title="COPY_TITLE"
          @click="emit('copy', money.each.amount, money.each.unit)"
        >
          {{ money.each.amount }}
        </button>
        <span v-if="money.converted" class="text-muted-foreground">{{
          ` ${unitName(money.each.unit)}`
        }}</span>
        <button
          v-for="other in bracketsOf(money.each.others, unitName)"
          :key="other.unit"
          :class="BRACKET"
          :title="COPY_TITLE"
          @click="emit('copy', other.amount, other.unit)"
        >
          {{ other.text }}
        </button>
        <span class="text-muted-foreground">{{ ` each` }}</span>
      </span>
      <span v-if="stackSize !== null" class="ew-stack text-muted-foreground tabular-nums">
        stack of {{ stackSize }}
      </span>
      <slot></slot>
    </div>
    <div v-if="band !== null" class="ew-band text-sm tabular-nums">
      <button
        :class="['ew-amount ew-band-low', AMOUNT]"
        :title="COPY_TITLE"
        @click="emit('copy', band.low, band.unit)"
      >
        {{ band.low }}
      </button>
      <span v-if="band.waits" class="ew-waits text-muted-foreground" :title="WAITS_TITLE">{{
        ` ${unitName(band.unit)} if you can wait${isRange ? ', up to ' : ''}`
      }}</span>
      <template v-else> – </template>
      <button
        v-if="isRange"
        :class="['ew-amount ew-band-high', AMOUNT]"
        :title="COPY_TITLE"
        @click="emit('copy', band.high, band.unit)"
      >
        {{ band.high }}
      </button>
      <span v-if="money.converted && !band.waits" class="text-muted-foreground">{{
        ` ${unitName(band.unit)}`
      }}</span>
      <span v-if="stackSize !== null" class="text-muted-foreground"> each</span>
    </div>
  </div>
</template>
