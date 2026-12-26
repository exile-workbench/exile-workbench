<script setup lang="ts">
// The PoE1 price-window frame (S24 R5, R11, D-S24P-2): APT's parsed item in, the price panel's PriceCheck over the PoE1
// adapter out, placed by apt/0007 between APT's filters and its listings. A new APT item object is a press: the check
// asks once per item. The door asks main's own origin, which adds the token; the host is the one apt/0008 registers.
import { ensurePanelStyle } from '@exile-workbench/price-panel/panel-style';
import PriceCheck from '@exile-workbench/price-panel/PriceCheck.vue';
import { computed } from 'vue';
import { hostless, mainOriginFetch, poe2Adapter } from '../poe2-panel/poe2-adapter.ts';
import { usePriceWindowOpen } from '../poe2-panel/price-window.ts';
import { createPoe1Adapter } from './adapter.ts';
import { panelItemOf, type AptItem } from './item-text.ts';
import { poe1Host } from './register.ts';

const props = defineProps<{ item: AptItem }>();
const open = usePriceWindowOpen();

ensurePanelStyle(globalThis.document);

// The PanelHost over the registered host is the PoE2 mount's (one host shape); the request and unit words are PoE1's.
const adapter = createPoe1Adapter(
  poe2Adapter(poe1Host() ?? hostless(), mainOriginFetch).host,
  () => undefined,
);

const item = computed(() => panelItemOf(props.item));
</script>

<template>
  <PriceCheck v-if="open" :adapter="adapter" :item="item" />
</template>
