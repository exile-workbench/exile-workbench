<script setup lang="ts">
// PoE1's quick price widget (S24 R6, R6a, R11): the shared QuickShell over the PoE1 adapter, so it stands, looks and closes
// as PoE2's. apt/0008 registers it with the host APT's IPC gives.
import { poe2Adapter } from '../poe2-panel/poe2-adapter.ts';
import type { QuickHost, QuickWidgetConfig } from '../poe2-panel/quick/quick-config.ts';
import QuickShell from '../poe2-panel/quick/QuickShell.vue';
import { createPoe1Adapter } from './adapter.ts';

const props = defineProps<{ config: QuickWidgetConfig; host: QuickHost }>();

// The PanelHost over the quick host is the PoE2 mount's (same host shape); the request and unit words are PoE1's.
const adapter = createPoe1Adapter(poe2Adapter(props.host, props.host.fetch).host, () => undefined);
</script>

<template>
  <QuickShell :config="config" :host="host" :adapter="adapter" />
</template>
