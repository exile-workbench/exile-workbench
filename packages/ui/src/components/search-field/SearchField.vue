<script setup lang="ts">
// SearchField (S14 HS6, R34): the kit Input with a clear control while non-empty (the browser's own one is off); Escape clears.
import { Input } from '@exile-workbench/ui/components/input';
import { computed } from 'vue';

const props = defineProps<{
  name?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** The longest text the search takes: the field holds no more. */
  maxlength?: number;
}>();
const model = defineModel<string>({ required: true });

// Only the attributes the caller set: the Input's props take no undefined (exactOptionalPropertyTypes).
const attrs = computed(() => ({
  ...(props.name === undefined ? {} : { name: props.name }),
  ...(props.placeholder === undefined ? {} : { placeholder: props.placeholder }),
  ...(props.ariaLabel === undefined ? {} : { ariaLabel: props.ariaLabel }),
  ...(props.maxlength === undefined ? {} : { maxlength: props.maxlength }),
}));

const clear = (): void => {
  model.value = '';
};
</script>

<template>
  <div class="relative inline-flex min-w-0 items-center" @keydown.esc="clear">
    <Input
      v-model="model"
      type="search"
      v-bind="attrs"
      class="pr-8 [&::-webkit-search-cancel-button]:hidden"
    />
    <button
      v-if="model !== ''"
      type="button"
      aria-label="clear"
      class="absolute right-1 inline-flex size-6 items-center justify-center rounded-sm text-ew-2 hover:bg-ew-hover hover:text-ew-text"
      @click="clear"
    >
      ×
    </button>
  </div>
</template>
