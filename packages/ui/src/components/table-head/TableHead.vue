<script setup lang="ts">
// TableHead (S14 HS6): a column's head, 12 px medium in text-2 with its first letter raised, a `th` or, with as="div", a grid's columnheader. `sort` makes it a 24 px button that emits `sort`; the mark's room is kept, so a pick moves nothing.
import { computed } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = withDefaults(
  defineProps<{
    as?: 'th' | 'div';
    align?: 'left' | 'right';
    /** The column's state in a sortable table; absent = the column does not sort. */
    sort?: 'none' | 'asc' | 'desc' | undefined;
  }>(),
  { as: 'th', align: 'left', sort: undefined },
);
const emit = defineEmits<{ sort: [] }>();

const ARIA = { none: 'none', asc: 'ascending', desc: 'descending' } as const;
const attrs = computed(() => ({
  ...(props.as === 'th' ? { scope: 'col' } : { role: 'columnheader' }),
  ...(props.sort === undefined ? {} : { 'aria-sort': ARIA[props.sort] }),
}));
const sorted = computed(() => props.sort === 'asc' || props.sort === 'desc');
</script>

<template>
  <component
    :is="props.as"
    v-bind="attrs"
    :class="[
      'text-ew-fs-1 font-medium whitespace-nowrap text-ew-2',
      props.align === 'right' ? 'text-right' : 'text-left',
    ]"
  >
    <span v-if="props.sort === undefined" class="inline-block first-letter:uppercase">
      <slot />
    </span>
    <button
      v-else
      type="button"
      :class="
        cn(
          '-mx-1 inline-flex h-6 items-center gap-1 rounded-sm px-1 hover:bg-ew-hover hover:text-ew-text',
          props.align === 'right' && 'flex-row-reverse',
          sorted && 'text-ew-text',
        )
      "
      @click="emit('sort')"
    >
      <span class="inline-block first-letter:uppercase"><slot /></span>
      <svg
        aria-hidden="true"
        viewBox="0 0 8 8"
        :class="
          cn('size-2 fill-current', !sorted && 'invisible', props.sort === 'asc' && 'rotate-180')
        "
      >
        <path d="M0 2h8L4 7z" />
      </svg>
    </button>
  </component>
</template>
