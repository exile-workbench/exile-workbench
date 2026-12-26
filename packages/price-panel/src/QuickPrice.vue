<script setup lang="ts">
// The quick price (S21 R30, R31): the compact block of one check inside the mount's widget frame, at its width. `open`
// false closes the door (the check unmounts), so its ask's hop closes and an unshared run is cancelled (S6 R23a).
import PriceCheck from './PriceCheck.vue';
import type { PanelItem, PriceGameAdapter } from './adapter.ts';

defineProps<{ adapter: PriceGameAdapter; item: PanelItem | null; open: boolean }>();
</script>

<template>
  <PriceCheck v-if="open && item !== null" :adapter="adapter" :item="item" compact />
</template>
