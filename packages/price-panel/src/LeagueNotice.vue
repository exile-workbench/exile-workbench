<script setup lang="ts">
// The panel's compact league notice (S16 R41, amendment of 09.12.2026): one line above the price block when the game's
// league is new, no longer listed or its list unknown, with Switch and Dismiss through main. No modal. A done switch
// is emitted, so the check asks again in the new league (review W3).
import type { Game, LeagueWatch } from '@exile-workbench/contracts';
import {
  GAME_LABEL,
  leagueNoticeOf,
  type LeagueNoticeWatch,
  type LeagueSwitchPhase,
} from '@exile-workbench/contracts/league-notice';
import { buttonVariants, cn, NOTICE_TONE } from '@exile-workbench/ui/recipes';
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import type { DoorFetch } from './adapter.ts';
import { dismissLeague, readLeagueWatch, switchLeague } from './league-door.ts';

const props = defineProps<{ fetch: DoorFetch; game: Game; item: unknown; compact?: boolean }>();
// Vue 3.2's call-signature form (EE2's compiler): the tuple form has no call signature there.
const emit = defineEmits<{ (e: 'switched', league: string): void }>();

// An `unread` phase is drawn before any watch is read: its line needs none.
const NO_WATCH = {
  configured: '',
  list: 'known',
  listed: null,
  offered: null,
  dismissed: false,
  unknownSinceMs: null,
} as const satisfies LeagueNoticeWatch;

const held = shallowRef<LeagueWatch | null>(null);
const phase = ref<LeagueSwitchPhase>({ kind: 'idle' });

const notice = computed(() =>
  held.value === null && phase.value.kind !== 'unread'
    ? null
    : leagueNoticeOf({
        game: GAME_LABEL[props.game],
        watch: held.value ?? NO_WATCH,
        phase: phase.value,
        // The panel holds no wall clock: the unknown-since time carries its date (S16 R41).
        nowMs: null,
      }),
);

/** Review W7: a throw on the way is the quiet `unread` line, never lost. */
const unread = (e: unknown): void => {
  phase.value = { kind: 'unread', reason: e instanceof Error ? e.message : String(e) };
};

const reload = (): void => {
  readLeagueWatch(props.fetch, props.game)
    .then((next) => {
      held.value = next;
      if (phase.value.kind === 'unread') {
        phase.value = { kind: 'idle' };
      }
    })
    .catch(unread);
};

const onSwitch = (league: string): void => {
  phase.value = { kind: 'switching', league };
  switchLeague(props.fetch, { game: props.game, league })
    .then((done) => {
      phase.value = done.phase;
      held.value = done.watch;
      if (done.phase.kind === 'switched') {
        // Review (b): the overlay window's header re-reads the league now, not at its next minute (ee2/0010, apt/0013).
        globalThis.dispatchEvent(new Event('ew-league-switched'));
        emit('switched', league);
      }
    })
    .catch((e: unknown) => {
      phase.value = { kind: 'failed', league, reason: e instanceof Error ? e.message : String(e) };
    });
};

const onDismiss = (league: string): void => {
  dismissLeague(props.fetch, { game: props.game, league })
    .then((next) => {
      phase.value = { kind: 'idle' };
      held.value = next;
    })
    .catch(unread);
};

onMounted(reload);
// A new item or game reads the watch again, so a switch made elsewhere shows at the next check.
watch(() => [props.game, props.item], reload);
</script>

<template>
  <!-- The panel sheet is @scope (.ew-ui) (panel-css.mjs): the wrapper is the scope root, the notice is styled inside it. -->
  <div v-if="notice !== null" class="ew-ui">
    <div
      :role="notice.tone === 'loud' ? 'alert' : 'status'"
      :class="
        cn(
          'mb-1 flex flex-wrap items-center gap-2 rounded-md border bg-ew-panel',
          compact === true ? 'px-2 py-0.5 text-ew-fs-1' : 'px-2 py-1 text-ew-fs-2',
          NOTICE_TONE[notice.tone],
        )
      "
    >
      <span class="min-w-0 flex-1">{{ notice.text }}</span>
      <button
        v-if="notice.switchTo !== null"
        type="button"
        :disabled="notice.busy"
        :class="buttonVariants({ variant: 'default' })"
        @click="onSwitch(notice.switchTo)"
      >
        {{ notice.switchText }}
      </button>
      <button
        v-if="notice.dismiss !== null"
        type="button"
        :disabled="notice.busy"
        :class="buttonVariants({ variant: 'ghost' })"
        @click="onDismiss(notice.dismiss)"
      >
        Dismiss
      </button>
    </div>
  </div>
</template>
