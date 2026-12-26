<script setup lang="ts">
// The switch (S14 HS6): shadcn-vue's switch on Reka's SwitchRoot and SwitchThumb, on the accent when on. A press counts 4 px around it. Busy, it takes no press and keeps the keyboard focus, which a disabled control loses.
import { SwitchRoot, SwitchThumb } from 'reka-ui';
import { computed, type HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';

const props = defineProps<{
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  /** Its last press is still being written. */
  busy?: boolean;
  class?: HTMLAttributes['class'];
}>();
const model = defineModel<boolean>({ required: true });

// Only the attributes the caller set: Reka's props take no undefined (exactOptionalPropertyTypes).
const attrs = computed(() => ({
  ...(props.id === undefined ? {} : { id: props.id }),
  ...(props.ariaLabel === undefined ? {} : { 'aria-label': props.ariaLabel }),
  ...(props.busy ? { 'aria-disabled': 'true' as const } : {}),
}));
const checked = computed({
  get: () => model.value,
  set: (on) => {
    if (!props.busy) {
      model.value = on;
    }
  },
});
</script>

<template>
  <SwitchRoot
    v-model="checked"
    v-bind="attrs"
    :disabled="props.disabled === true"
    :class="
      cn(
        'group relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-ew-border-int bg-ew-control transition-colors duration-(--w-t-micro) after:absolute after:-inset-1 aria-disabled:cursor-progress aria-disabled:opacity-60 disabled:cursor-not-allowed disabled:border-ew-border data-[state=checked]:border-ew-accent data-[state=checked]:bg-ew-accent data-[state=checked]:disabled:border-ew-border data-[state=checked]:disabled:bg-ew-selected',
        props.class,
      )
    "
  >
    <SwitchThumb
      class="block size-4 translate-x-0.5 rounded-full bg-ew-text transition-transform duration-(--w-t-micro) group-disabled:bg-ew-3 data-[state=checked]:translate-x-4"
    />
  </SwitchRoot>
</template>
