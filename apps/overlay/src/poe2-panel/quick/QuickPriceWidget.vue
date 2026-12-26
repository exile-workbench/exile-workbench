<script setup lang="ts">
// PoE2's quick price widget (S6 R32): the shared QuickShell over the PoE2 adapter, a waystone's danger under its price (S20 R32). ee2/0003 registers it by this path.
import { isWaystone } from '@exile-workbench/contracts/pob';
import { poe2Adapter } from '../poe2-adapter.ts';
import type { QuickHost, QuickWidgetConfig } from './quick-config.ts';
import QuickShell from './QuickShell.vue';
import WaystoneCard from './WaystoneCard.vue';

const props = defineProps<{ config: QuickWidgetConfig; host: QuickHost }>();

const adapter = poe2Adapter(props.host, props.host.fetch);
</script>

<template>
  <QuickShell v-slot="{ item }" :config="config" :host="host" :adapter="adapter">
    <WaystoneCard v-if="isWaystone(item.itemText)" :item="item" :fetch="host.fetch" />
  </QuickShell>
</template>
