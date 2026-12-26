<script setup lang="ts">
// The `ew-price-panel` wrapper (S6 R3, R29, S21 R3): EE2's parsed item in, the price panel's PriceCheck over the PoE2
// adapter out. The check asks once per item, unit or unique pick, a new EE2 item object being a press, and auto-copies
// through main. The door asks main's own origin, which adds the token; the unit and auto-copy come from EE2's
// price-check config through the host 0003 registers.
import PriceCheck from '@exile-workbench/price-panel/PriceCheck.vue';
import { computed } from 'vue';
import { hostless, mainOriginFetch, poe2Adapter } from './poe2-adapter.ts';
import { usePriceWindowOpen } from './price-window.ts';
import { panelHost } from './quick/quick-config.ts';

/** The members of EE2's `ParsedItem` the panel reads (written out: its type lives in the vendor tree). */
type EwItem = {
  readonly rawText: string;
  readonly isUnidentified: boolean;
  readonly info: { readonly namespace: string; readonly refName: string };
};

const props = defineProps<{ item: EwItem }>();
const open = usePriceWindowOpen();

// 0003 registers the host at load, before any price window mounts.
const adapter = poe2Adapter(panelHost() ?? hostless(), mainOriginFetch);

// R29: an unidentified item EE2 resolved to one unique asks with that unique's name.
const resolvedUnique = (item: EwItem): string | undefined =>
  item.isUnidentified && item.info.namespace === 'UNIQUE' && item.info.refName !== ''
    ? item.info.refName
    : undefined;

// One panel item per EE2 item object: EE2 parses every press of the price key anew, the same item included.
const item = computed(() => {
  const unidUnique = resolvedUnique(props.item);
  return unidUnique === undefined
    ? { itemText: props.item.rawText }
    : { itemText: props.item.rawText, unidUnique };
});
</script>

<template>
  <PriceCheck v-if="open" :adapter="adapter" :item="item" />
</template>
