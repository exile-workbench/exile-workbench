<script setup lang="ts">
// The select (S14 HS6): shadcn-vue's select on Reka's parts in one component, a 32 px trigger and a
// portalled list of the given options.
import {
  SelectContent,
  SelectItem,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui';
import { computed, type HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

/** @public HS6 seam for the screens. */
export type SelectOption = { readonly value: string; readonly label: string };

const props = defineProps<{
  options: readonly SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  name?: string;
  class?: HTMLAttributes['class'];
}>();
const model = defineModel<string>({ required: true });

// Only the attributes the caller set: Reka's props take no undefined (exactOptionalPropertyTypes).
const rootAttrs = computed(() => (props.name === undefined ? {} : { name: props.name }));
const triggerAttrs = computed(() =>
  props.ariaLabel === undefined ? {} : { 'aria-label': props.ariaLabel },
);
const valueAttrs = computed(() =>
  props.placeholder === undefined ? {} : { placeholder: props.placeholder },
);
</script>

<template>
  <SelectRoot v-model="model" v-bind="rootAttrs">
    <SelectTrigger
      v-bind="triggerAttrs"
      :class="
        cn(
          'inline-flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-ew-border-int bg-ew-control px-3 text-ew-fs-2 text-ew-text',
          props.class,
        )
      "
    >
      <SelectValue v-bind="valueAttrs" class="min-w-0 truncate" />
      <svg aria-hidden="true" viewBox="0 0 12 12" class="size-3 shrink-0 fill-current text-ew-2">
        <path d="M3 4l3 4 3-4z" />
      </svg>
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        class="min-w-(--reka-select-trigger-width) rounded-md border border-ew-border bg-ew-panel p-1 text-ew-text shadow-md"
      >
        <SelectViewport>
          <SelectItem
            v-for="option in props.options"
            :key="option.value"
            :value="option.value"
            class="flex h-8 cursor-default items-center rounded-sm px-2 text-ew-fs-2 outline-none data-highlighted:bg-ew-hover data-[state=checked]:text-ew-accent"
          >
            <SelectItemText>{{ option.label }}</SelectItemText>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
