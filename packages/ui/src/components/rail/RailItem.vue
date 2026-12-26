<script setup lang="ts">
// RailItem (S14 HS6, R27): one 32 px row of a Rail, a link with `href` (aria-current=page when active), else a pick (aria-pressed). The active one shows by fill, ink and weight. The focus ring is drawn inside the row: a rail at the page's edge clips what stands out.
import { RovingFocusItem } from 'reka-ui';
import { computed } from 'vue';
import { Button } from '../button/index.ts';

const props = defineProps<{ active: boolean; href?: string }>();
const emit = defineEmits<{ click: [event: MouseEvent] }>();

const attrs = computed(() =>
  props.href === undefined
    ? { 'aria-pressed': props.active }
    : { href: props.href, ...(props.active ? { 'aria-current': 'page' } : {}) },
);
</script>

<template>
  <RovingFocusItem as-child :active="props.active">
    <Button
      :as="props.href === undefined ? 'button' : 'a'"
      size="row"
      variant="ghost"
      v-bind="attrs"
      :class="[
        'min-w-0 focus-visible:-outline-offset-2',
        props.active ? 'bg-ew-control font-medium' : 'text-ew-2',
      ]"
      @click="emit('click', $event)"
    >
      <slot />
    </Button>
  </RovingFocusItem>
</template>
