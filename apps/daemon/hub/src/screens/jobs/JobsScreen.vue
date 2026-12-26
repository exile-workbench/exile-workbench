<script setup lang="ts">
// The Jobs screen (S15a R2, R3, R21-R24, R27): GET /jobs at mount, per 5000 ms and on resync, Run now and Stop over S10's routes, an opened row's runs, and the worker switches over GET /settings.
import {
  JobRunAnswerSchema,
  JobsAnswerSchema,
  JobStopAnswerSchema,
  type HubGame,
  type JobsAnswer,
  type SettingsSection,
} from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { Meter } from '@exile-workbench/ui/components/meter';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { computed, onMounted, ref, watch } from 'vue';
import { readErrorText, type HubRead } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import StateChip from '../shared/StateChip.vue';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import { fmtClock } from '../../shell/time.ts';
import CaretIcon from '../shared/CaretIcon.vue';
import RowStops from '../shared/RowStops.vue';
import { errorOf, jobPath, useJobRuns } from './job-runs.ts';
import JobSwitch from './JobSwitch.vue';
import { jobRows, refusalSentence, runRows } from './jobs-view.ts';
import { useSwitchSettings } from './switch-settings.ts';
import { MISSING } from '../shared/text.ts';
import { switchOf } from './switch-view.ts';

defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 5000;
const CONFLICT = 409;

const deps = useHubDeps();
const last = ref<{ answer: JobsAnswer; readAt: number } | null>(null);
const failure = ref<string | null>(null);
const inFlight = ref(false);
/** A write's refusal: its sentence and the job Run anyway forces, null when it cannot be forced. */
const notice = ref<{ text: string; forceJob: string | null } | null>(null);
const busy = ref<readonly string[]>([]);
const open = ref<string | null>(null);
const { runs, runsFailure, runsBusy, fetchRuns, older, dropRuns } = useJobRuns(deps.read, open);
const readJobs = async (): Promise<void> => {
  if (inFlight.value) {
    return;
  }
  inFlight.value = true;
  try {
    const r = await deps.read('/jobs', JobsAnswerSchema);
    if (r.kind === 'ok') {
      // eslint-disable-next-line no-restricted-properties -- the answer's read time (R4); HUB_DEPS has no clock (D-S15a-X1), the screen tests fake it
      last.value = { answer: r.value, readAt: Date.now() };
      failure.value = null;
    } else {
      failure.value = readErrorText(r);
    }
  } finally {
    inFlight.value = false;
  }
};

const startJobs = (): void => {
  readJobs().catch((error: unknown) => {
    failure.value = errorOf(error);
  });
};

onMounted(startJobs);
usePoll(startJobs, POLL_MS);
useResync(startJobs);
const {
  settings,
  failure: settingsFailure,
  start: readSettings,
  held,
  hold,
} = useSwitchSettings(deps, POLL_MS);
// One block for both reads: they fail together when the daemon is down.
const readFailure = computed(() => failure.value ?? settingsFailure.value);
const retry = (): void => {
  startJobs();
  readSettings();
};

// A write's answer: 2xx re-reads /jobs at once, a 409 shows its reason's sentence, anything else what the daemon said.
const settle = (name: string, r: HubRead<unknown>): void => {
  if (r.kind === 'ok') {
    notice.value = null;
    startJobs();
    return;
  }
  const sentence =
    r.kind === 'refused' && r.status === CONFLICT
      ? refusalSentence(r.error?.details?.['reason'])
      : null;
  const said = r.kind === 'refused' && r.error === null ? 'The run was refused' : readErrorText(r);
  notice.value = {
    text: sentence?.text ?? said,
    forceJob: sentence?.forceable === true ? name : null,
  };
};

// One write per row at a time: no action of the row takes a press while it runs (R23).
const withRow = async (name: string, send: () => Promise<HubRead<unknown>>): Promise<void> => {
  if (busy.value.includes(name)) {
    return;
  }
  busy.value = [...busy.value, name];
  try {
    settle(name, await send());
  } finally {
    busy.value = busy.value.filter((n) => n !== name);
  }
};

const fireRow = (name: string, send: () => Promise<HubRead<unknown>>): void => {
  withRow(name, send).catch((error: unknown) => {
    notice.value = { text: errorOf(error), forceJob: null };
  });
};

const runNow = (name: string): void => {
  fireRow(name, async () =>
    deps.read(jobPath(name, 'run'), JobRunAnswerSchema, { method: 'POST', body: {} }),
  );
};
const runAnyway = (name: string): void => {
  fireRow(name, async () =>
    deps.read(jobPath(name, 'run'), JobRunAnswerSchema, {
      method: 'POST',
      body: { force: true },
    }),
  );
};
const stop = (name: string): void => {
  fireRow(name, async () =>
    deps.read(jobPath(name, 'stop'), JobStopAnswerSchema, { method: 'POST' }),
  );
};

const toggle = (name: string, kind: string): void => {
  dropRuns();
  if (open.value === name) {
    open.value = null;
    return;
  }
  open.value = name;
  if (kind === 'child') {
    fetchRuns(name, undefined);
  }
};

const sectionOf = (owner: string): SettingsSection | undefined =>
  settings.value?.sections.find((s) => s.name === owner);

const rows = computed(() => {
  const at = last.value;
  if (at === null) {
    return [];
  }
  const views = jobRows(at.answer, at.readAt);
  return at.answer.jobs.map((job, i) => ({
    view: views[i],
    job,
    section: sectionOf(job.owner),
    hasSwitch: switchOf(sectionOf(job.owner), job.status) !== null,
  }));
});
const openLast = computed(() => {
  const name = open.value;
  return name === null
    ? null
    : (last.value?.answer.jobs.find((j) => j.status.name === name) ?? null);
});
// A run that ended while its row is open joins the rows held.
watch(
  () => ({ name: openLast.value?.status.name, run: openLast.value?.last?.id }),
  (now, then) => {
    if (
      now.name !== undefined &&
      now.name === then.name &&
      now.run !== then.run &&
      !runsBusy.value
    ) {
      fetchRuns(now.name, undefined);
    }
  },
);
const asOf = computed(() =>
  failure.value !== null && last.value !== null ? `as of ${fmtClock(last.value.readAt)}` : null,
);
const lastLog = computed(() => {
  const run = openLast.value?.last;
  return run === null || run === undefined ? null : (runRows([run])[0]?.log ?? null);
});
const pageRows = computed(() => (runs.value === null ? [] : runRows(runs.value.rows)));
</script>

<template>
  <div class="flex w-full flex-col gap-4">
    <Panel title="Jobs">
      <template #actions>
        <Badge v-if="asOf !== null" variant="warn">{{ asOf }}</Badge>
      </template>
      <ReadFailed
        v-if="readFailure !== null"
        :reason="readFailure"
        :busy="inFlight"
        class="mb-3"
        @retry="retry"
      />
      <ReadPending v-else-if="last === null" />
      <div v-if="notice !== null" class="mb-3 flex items-center gap-2">
        <Banner kind="error" :text="notice.text" class="flex-1" />
        <Button
          v-if="notice.forceJob !== null"
          variant="outline"
          :busy="busy.includes(notice.forceJob)"
          @click="runAnyway(notice.forceJob)"
        >
          Run anyway
        </Button>
      </div>
      <p v-if="last !== null && rows.length === 0" class="text-ew-2">no jobs in this answer</p>
      <RowStops v-else-if="last !== null"
        ><table class="w-full text-ew-fs-2 [&_td:not(:last-child)]:pr-3 [&_th]:pr-3">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>Job</TableHead>
              <TableHead>On</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Last run</TableHead>
              <TableHead>Next run</TableHead>
              <TableHead><span class="sr-only">Actions</span></TableHead>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in rows" :key="row.job.status.name">
              <tr
                v-if="row.view !== undefined"
                :id="`job-${row.view.id}`"
                class="ew-stops h-10 border-b border-ew-border"
              >
                <td>
                  <button
                    type="button"
                    :aria-expanded="open === row.view.id"
                    :title="row.view.id"
                    class="inline-flex h-7 items-center gap-2 rounded-sm text-left whitespace-nowrap text-ew-text hover:underline"
                    @click="toggle(row.view.id, row.job.status.kind)"
                  >
                    <CaretIcon :to="open === row.view.id ? 'down' : 'right'" />{{ row.view.name }}
                  </button>
                </td>
                <td>
                  <JobSwitch
                    v-if="row.hasSwitch && row.section !== undefined"
                    :owner="row.job.owner"
                    :section="row.section"
                    :trade="sectionOf('trade')"
                    :row="row.job.status"
                    :disabled="busy.includes(row.view.id) || held.includes(row.job.owner)"
                    :hold="async (send) => hold(row.job.owner, send)"
                  />
                  <span v-else class="text-ew-2">{{ MISSING }}</span>
                </td>
                <td>
                  <span class="flex items-center gap-2 tabular-nums">
                    <StateChip :variant="row.view.state.variant">{{
                      row.view.state.text
                    }}</StateChip>
                    <template v-if="row.view.progress !== null">
                      <span class="whitespace-nowrap">{{ row.view.progress.text }}</span>
                      <span class="w-16"><Meter :pct="row.view.progress.pct" :tone="null" /></span>
                    </template>
                  </span>
                </td>
                <td class="whitespace-nowrap">
                  <span class="inline-flex items-center gap-1">
                    {{ row.view.last }}
                    <StateChip
                      v-if="row.view.outcome !== null"
                      :variant="row.view.outcome.variant"
                      >{{ row.view.outcome.text }}</StateChip
                    >
                  </span>
                </td>
                <td class="whitespace-nowrap">{{ row.view.next }}</td>
                <td>
                  <span class="flex items-center justify-end gap-2">
                    <Button
                      v-if="row.view.canStop"
                      variant="ghost"
                      :class="
                        row.view.progress === null ? 'text-ew-2 hover:text-ew-neg' : 'text-ew-neg'
                      "
                      :busy="busy.includes(row.view.id)"
                      @click="stop(row.view.id)"
                      >Stop run</Button
                    >
                    <Button
                      variant="outline"
                      :busy="busy.includes(row.view.id)"
                      @click="runNow(row.view.id)"
                      >Run now</Button
                    >
                  </span>
                </td>
              </tr>
              <tr v-if="open === row.job.status.name">
                <td colspan="6" class="border-b border-ew-border py-3 pl-5">
                  <p v-if="row.job.status.kind === 'in-process'" class="text-ew-2">
                    This job runs inside the daemon and keeps no list of its runs.
                  </p>
                  <template v-else>
                    <ReadFailed
                      v-if="runsFailure !== null"
                      :reason="runsFailure.text"
                      :busy="runsBusy"
                      class="mb-3"
                      @retry="fetchRuns(row.job.status.name, runsFailure.before)"
                    />
                    <ReadPending v-if="runs === null && runsFailure === null" />
                    <p v-else-if="runs !== null && pageRows.length === 0" class="text-ew-2">
                      no runs yet
                    </p>
                    <table v-else-if="runs !== null" aria-label="runs" class="w-full">
                      <thead>
                        <tr class="h-8 border-b border-ew-border text-left text-ew-2">
                          <TableHead>Run</TableHead>
                          <TableHead>Took</TableHead>
                          <TableHead>Started</TableHead>
                          <TableHead>Outcome</TableHead>
                          <TableHead>Progress</TableHead>
                          <TableHead>Stopped by</TableHead>
                          <TableHead>Exit code</TableHead>
                          <TableHead>Error</TableHead>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="r in pageRows"
                          :key="r.id"
                          class="h-8 border-b border-ew-border tabular-nums text-ew-2"
                        >
                          <td class="whitespace-nowrap text-ew-text">{{ r.span }}</td>
                          <td class="whitespace-nowrap">{{ r.duration }}</td>
                          <td>{{ r.trigger }}</td>
                          <td>
                            <StateChip v-if="r.outcome !== null" :variant="r.outcome.variant">{{
                              r.outcome.text
                            }}</StateChip>
                          </td>
                          <td class="whitespace-nowrap">{{ r.progress }}</td>
                          <td>{{ r.stoppedBy }}</td>
                          <td>{{ r.exitCode }}</td>
                          <td>{{ r.error }}</td>
                        </tr>
                      </tbody>
                    </table>
                    <Button v-if="runs?.more === true" variant="outline" class="mt-2" @click="older"
                      >Older</Button
                    >
                    <template v-if="lastLog !== null">
                      <p class="mt-3 mb-1 text-ew-2">Last run's output</p>
                      <pre
                        class="wrap-anywhere whitespace-pre-wrap font-mono text-ew-fs-1 text-ew-2"
                        >{{ lastLog.join('\n') }}</pre>
                    </template>
                  </template>
                </td>
              </tr>
            </template>
          </tbody>
        </table></RowStops
      >
    </Panel>
  </div>
</template>
