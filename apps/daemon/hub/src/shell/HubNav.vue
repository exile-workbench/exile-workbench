<script setup lang="ts">
// HubNav (S14 R21, R27): the 200 px nav on the kit's Rail, one group per shown section, each screen a 32 px row link; the current one with aria-current=page. One tab stop, the arrow keys move inside.
import type { HubGame } from '@exile-workbench/contracts';
import { Rail, RailItem } from '@exile-workbench/ui/components/rail';
import type { NavSection } from './nav.ts';
import { hashOf } from './route.ts';

const props = defineProps<{
  nav: readonly NavSection[];
  currentId: string | undefined;
  game: HubGame;
}>();

const SECTION_LABEL = { sell: 'Sell', wealth: 'Wealth', market: 'Market', run: 'Run' } as const;
</script>

<template>
  <Rail
    v-bind="{ ariaLabel: 'Hub' }"
    class="w-[200px] shrink-0 gap-3 border-r border-ew-border py-2"
  >
    <section v-for="group in props.nav" :key="group.section" class="flex flex-col">
      <h2 class="px-3 pb-1 text-ew-fs-1 font-medium uppercase text-ew-2">
        {{ SECTION_LABEL[group.section] }}
      </h2>
      <RailItem
        v-for="item in group.items"
        :key="item.id"
        :active="item.id === props.currentId"
        :href="hashOf(item.section, item.id, {}, props.game)"
      >
        {{ item.title }}
      </RailItem>
    </section>
  </Rail>
</template>
