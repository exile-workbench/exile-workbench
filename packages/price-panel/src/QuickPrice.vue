<script setup lang="ts">
// The quick price: the compact block of one check inside the mount's widget frame, at its width. `open`
// false closes the door (the check unmounts), so its ask's hop closes and an unshared run is cancelled.
import PriceCheck from './PriceCheck.vue';
import type { PanelItem, PriceGameAdapter } from './adapter.ts';

defineProps<{ adapter: PriceGameAdapter; item: PanelItem | null; open: boolean }>();
</script>

<template>
  <PriceCheck v-if="open && item !== null" :adapter="adapter" :item="item" compact />
</template>
