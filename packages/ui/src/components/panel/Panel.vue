<script setup lang="ts">
// Panel (S14 HS6, R34): a block on the panel fill, a head with the title and the actions slot, the body below.
// A head too narrow for its actions wraps them onto a taller head; the title keeps its own width.
const props = defineProps<{ title?: string }>();
</script>

<template>
  <section class="flex min-w-0 flex-col rounded-lg border border-ew-border bg-ew-panel">
    <header
      class="flex min-h-14 min-w-0 items-center gap-2 border-b border-ew-border px-4 py-2 text-ew-fs-3 text-ew-text"
    >
      <h2 v-if="props.title !== undefined" class="shrink-0 font-medium">
        {{ props.title }}
      </h2>
      <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        <slot name="actions" />
      </div>
    </header>
    <div class="min-w-0 p-4">
      <slot />
    </div>
  </section>
</template>
