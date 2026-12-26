<script setup lang="ts">
// The Configure page (S16 R16, R22): GET /settings at mount, on each settings.changed and on each resync, what a first start lacks as one block, one panel per section in the answer's order, and Open Hub.
import {
  SettingsAnswerSchema,
  Trade2LeaguesAnswerSchema,
  type SettingsSection,
} from '@exile-workbench/contracts';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { computed, onMounted, ref, watch } from 'vue';
import { readErrorText } from '../shell/api.ts';
import { useBus, useResync } from '../shell/bus.ts';
import { useHubDeps } from '../shell/deps.ts';
import { canLogIn, gameOf, hasContact, missingOf } from './first-start.ts';
import { createLeagueSwitch } from './league-switch.ts';
import LeagueNotices from './LeagueNotices.vue';
import SectionForm from './SectionForm.vue';
import SessionField from './SessionField.vue';

const props = defineProps<{ nowMs: () => number }>();

const deps = useHubDeps();
const sections = ref<readonly SettingsSection[]>([]);

const listed = ref<readonly string[] | null>(null);
const failure = ref<string | null>(null);
const leaguesAsked = ref(false);
// S16 R41, R44: the league notices of both games and the session flag, from /status.
const leagueSwitch = createLeagueSwitch(deps);
const NOTICE_GAMES = ['poe2', 'poe1'] as const;
const search = window.location.search;
const login = canLogIn(search);
const trade = computed(() => sections.value.find((section) => section.name === 'trade'));
// S38 R16: what pricing still lacks, named once the settings were read.
const missing = computed(() =>
  sections.value.length === 0
    ? []
    : missingOf({
        ...{ trade: trade.value?.value, session: leagueSwitch.session.value },
        ...{ game: gameOf(search), login, unsent: leagueSwitch.unsent.value },
      }),
);

// A contact saved since the daemon's start is not used before the next one: until then the list would be refused.
const tradeOff = computed(
  () => !hasContact(trade.value?.value) || leagueSwitch.unsent.value !== null,
);
const leagues = computed(() => (tradeOff.value ? 'trade-off' : listed.value));

// R19: GGG's ids in GGG's order, null (a plain input) when the list failed; a failure clears the latch so the next reload asks again (B-W1).
const loadLeagues = async (): Promise<void> => {
  const answer = await deps.read('/trade2/data/leagues', Trade2LeaguesAnswerSchema);
  listed.value = answer.kind === 'ok' ? answer.value.result.map((league) => league.id) : null;
  leaguesAsked.value = answer.kind === 'ok';
};

// deps.read answers every failure as a value: a rejection is a bug, shown in the banner.
const onFault = (error: unknown): void => {
  failure.value = error instanceof Error ? error.message : String(error);
};

const loadSettings = async (): Promise<void> => {
  const answer = await deps.read('/settings', SettingsAnswerSchema);
  if (answer.kind !== 'ok') {
    failure.value = readErrorText(answer);
    return;
  }
  sections.value = answer.value.sections;
  failure.value = null;
};

// The settings and /status say whether the daemon can ask for the leagues at all: both first.
const loadAll = async (): Promise<void> => {
  await Promise.all([loadSettings(), leagueSwitch.load()]);
  if (!tradeOff.value && !leaguesAsked.value) {
    leaguesAsked.value = true;
    await loadLeagues();
  }
};

const reload = (): void => {
  loadAll().catch(onFault);
};

// A switch re-reads the sections itself: a trade form left on the old league would write it back on Save, and the
// settings.changed frame does not arrive while the bus is down.
watch(
  () => NOTICE_GAMES.some((game) => leagueSwitch.phases.value[game].kind === 'switched'),
  (switched) => {
    if (switched) {
      loadSettings().catch(onFault);
    }
  },
);

useBus('settings.changed', reload);
useResync(reload);
onMounted(reload);

const openHub = (): void => {
  // R22: the Configure window's handler opens it in the default browser (R14).
  window.open('/hub/');
};
</script>

<template>
  <main class="flex min-h-screen w-full flex-col gap-4 bg-ew-bg p-4 text-ew-text">
    <header class="flex items-center gap-3">
      <h1 class="text-ew-fs-3 font-medium">Configure</h1>
      <div class="ml-auto">
        <Button variant="ghost" @click="openHub">Open Hub</Button>
      </div>
    </header>
    <Banner v-if="failure !== null" kind="error" :text="failure" />
    <Panel v-if="missing.length > 0" title="To price items Exile Workbench needs">
      <ol class="flex list-decimal flex-col gap-2 pl-5 text-ew-fs-2">
        <li v-for="text in missing" :key="text">{{ text }}</li>
      </ol>
    </Panel>
    <LeagueNotices :games="NOTICE_GAMES" :state="leagueSwitch" :now-ms="props.nowMs" />
    <SessionField
      :present="leagueSwitch.session.value"
      :refused="leagueSwitch.sessionRefused.value"
      :login="login"
      @saved="reload"
    />
    <SectionForm
      v-for="section in sections"
      :key="section.name"
      :section="section"
      :leagues="leagues"
      :now-ms="props.nowMs"
    />
  </main>
</template>
