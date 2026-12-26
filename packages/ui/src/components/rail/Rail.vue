<script setup lang="ts">
// Rail (S14 HS6, R27) on Reka's RovingFocusGroup: a nav whose items are one tab stop, entered on the current one, the up and down arrows moving inside. Its children are RailItems; headings between them are allowed.
import { RovingFocusGroup } from 'reka-ui';

const props = defineProps<{ ariaLabel: string }>();
</script>

<template>
  <RovingFocusGroup
    as="nav"
    orientation="vertical"
    loop
    v-bind="{ 'aria-label': props.ariaLabel }"
    class="flex min-w-0 flex-col"
  >
    <slot />
  </RovingFocusGroup>
</template>
