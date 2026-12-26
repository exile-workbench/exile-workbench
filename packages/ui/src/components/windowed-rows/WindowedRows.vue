<script setup lang="ts" generic="T">
// WindowedRows (S14 HS6, R34): a fixed-height scroll box that keeps only the rows in view plus overscan in the DOM. A focus ring is drawn inside its element: the box clips what stands out.
import { computed, ref } from 'vue';
import { windowOf } from './window.ts';

const props = withDefaults(
  defineProps<{ items: readonly T[]; rowHeight: number; height: number; overscan?: number }>(),
  { overscan: 8 },
);
defineSlots<{ row: (props: { item: T; index: number }) => unknown }>();

const scrollTop = ref(0);
const range = computed(() =>
  windowOf(scrollTop.value, props.height, props.rowHeight, props.items.length, props.overscan),
);
const shown = computed(() =>
  props.items
    .slice(range.value.first, range.value.last)
    .map((item, i) => ({ item, index: range.value.first + i })),
);

const onScroll = (event: Event): void => {
  if (event.target instanceof HTMLElement) {
    scrollTop.value = event.target.scrollTop;
  }
};
</script>

<template>
  <div
    class="relative overflow-y-auto [&_:focus-visible]:-outline-offset-2"
    :style="{ height: `${props.height}px` }"
    @scroll="onScroll"
  >
    <div class="relative" :style="{ height: `${props.items.length * props.rowHeight}px` }">
      <div
        class="absolute inset-x-0 top-0"
        :style="{ transform: `translateY(${range.first * props.rowHeight}px)` }"
      >
        <div
          v-for="row in shown"
          :key="row.index"
          class="flex items-center"
          :style="{ height: `${props.rowHeight}px` }"
        >
          <slot name="row" :item="row.item" :index="row.index" />
        </div>
      </div>
    </div>
  </div>
</template>
