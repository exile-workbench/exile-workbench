<script setup lang="ts">
// The league notices (S16 R41, amendment of 09.12.2026): one compact block per game that has something to say, with
// Switch and Dismiss. Shared by the Configure page and the Hub's header.
import type { Game } from '@exile-workbench/contracts';
import { GAME_LABEL, leagueNoticeOf } from '@exile-workbench/contracts/league-notice';
import { Button } from '@exile-workbench/ui/components/button';
import { cn } from '@exile-workbench/ui/lib/cn';
import { NOTICE_TONE } from '@exile-workbench/ui/recipes';
import { computed } from 'vue';
import { nowMs as wallNowMs } from '../adapters/clock.ts';
import type { LeagueSwitch } from './league-switch.ts';

const props = defineProps<{ games: readonly Game[]; state: LeagueSwitch; nowMs?: () => number }>();

const notices = computed(() =>
  props.games.flatMap((game) => {
    const watch = props.state.watches.value?.[game];
    if (watch === undefined) {
      return [];
    }
    const phase = props.state.phases.value[game];
    // With no contact nobody asks for the list: that it is unknown is no news.
    if (props.state.unsent.value !== null && watch.list === 'unknown' && phase.kind === 'idle') {
      return [];
    }
    const notice = leagueNoticeOf({
      game: GAME_LABEL[game],
      watch,
      phase,
      nowMs: (props.nowMs ?? wallNowMs)(),
    });
    return notice === null ? [] : [{ game, notice }];
  }),
);

const onSwitch = (game: Game, league: string): void => {
  props.state.switchTo(game, league).catch((e: unknown) => {
    props.state.fault(game, e);
  });
};
const onDismiss = (game: Game, league: string): void => {
  props.state.dismiss(game, league).catch((e: unknown) => {
    props.state.fault(game, e);
  });
};
</script>

<template>
  <div v-if="notices.length > 0" class="flex flex-col gap-2">
    <div
      v-for="{ game, notice } in notices"
      :key="game"
      :role="notice.tone === 'loud' ? 'alert' : 'status'"
      :class="
        cn(
          'flex flex-wrap items-center gap-3 rounded-md border bg-ew-panel px-3 py-2 text-ew-fs-2',
          NOTICE_TONE[notice.tone],
        )
      "
    >
      <span class="min-w-0 flex-1">{{ notice.text }}</span>
      <Button
        v-if="notice.switchTo !== null"
        :busy="notice.busy"
        @click="onSwitch(game, notice.switchTo)"
      >
        {{ notice.switchText }}
      </Button>
      <Button
        v-if="notice.dismiss !== null"
        variant="ghost"
        :busy="notice.busy"
        @click="onDismiss(game, notice.dismiss)"
      >
        Dismiss
      </Button>
    </div>
  </div>
</template>
