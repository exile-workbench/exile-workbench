<script setup lang="ts">
// NoLeague (S15b R27, S15c R28): the one line of a screen whose game has no league, with where to set it and the link there.
import type { HubGame } from '@exile-workbench/contracts';
import { Banner } from '@exile-workbench/ui/components/banner';
import { noLeagueText } from '../../header-league.ts';
import { configureUrl } from '../../shell/configure-url.ts';

const props = defineProps<{ game: HubGame }>();
</script>

<template>
  <Banner kind="warn" :text="noLeagueText(props.game)">
    <a
      :href="configureUrl(props.game)"
      class="ml-2 rounded-sm text-ew-accent underline-offset-2 hover:underline"
      >Open Configure</a
    >
  </Banner>
</template>
