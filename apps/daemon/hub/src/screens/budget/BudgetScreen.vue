<script setup lang="ts">
// The Budget screen (S15a R2, R3, R19, S31 R10): GET /status and GET /bank/identities at mount, per 5000 ms and on resync, one read at a time, the bank's panels with meters over the last good answer.
import { BankIdentitiesAnswerSchema, type HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Meter } from '@exile-workbench/ui/components/meter';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { computed, onMounted, ref, shallowRef } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import CopyButton from '../shared/CopyButton.vue';
import StateChip from '../shared/StateChip.vue';
import { useStatusRead } from '../shared/status-read.ts';
import { MISSING } from '../shared/text.ts';
import { budgetPanels, identityRows, type IdentityRow } from './budget-view.ts';

defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 5000;

const deps = useHubDeps();
const { last, failure, inFlight, asOf, fail, start } = useStatusRead(POLL_MS);

// S31 R10, D25: the other identities, the same in both games. A refused read says so.
const others = shallowRef<readonly IdentityRow[]>([]);
const othersFailure = ref<string | null>(null);
const othersInFlight = ref(false);
const readIdentities = async (): Promise<void> => {
  if (othersInFlight.value) {
    return;
  }
  othersInFlight.value = true;
  try {
    const r = await deps.read('/bank/identities', BankIdentitiesAnswerSchema);
    others.value = r.kind === 'ok' ? identityRows(r.value) : [];
    othersFailure.value = r.kind === 'ok' ? null : readErrorText(r);
  } finally {
    othersInFlight.value = false;
  }
};

const startOthers = (): void => {
  readIdentities().catch(fail);
};
onMounted(startOthers);
usePoll(startOthers, POLL_MS);
useResync(startOthers);
const retry = (): void => {
  start();
  startOthers();
};

const view = computed(() =>
  last.value === null ? null : budgetPanels(last.value.status.budget, last.value.readAt),
);
</script>

<template>
  <div class="flex w-full flex-col gap-4">
    <div v-if="failure !== null" class="flex items-center gap-3">
      <ReadFailed class="min-w-0 flex-1" :reason="failure" :busy="inFlight" @retry="retry" />
      <Badge v-if="asOf !== null" variant="warn">{{ asOf }}</Badge>
    </div>
    <ReadPending v-if="view === null && failure === null" />
    <Panel v-if="view?.kind === 'empty'" title="Budget">
      <p class="text-ew-fs-2 text-ew-2">{{ view.text }}</p>
    </Panel>
    <template v-if="view?.kind === 'panels'">
      <div class="grid w-full grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Background searches">
          <div class="flex flex-col gap-2 text-ew-fs-2">
            <div class="flex items-center gap-3">
              <span class="tabular-nums text-ew-text">{{ view.background.used }}</span>
              <span class="text-ew-2">{{ view.background.reset }}</span>
            </div>
            <Meter :pct="view.background.pct" :tone="view.background.tone" />
          </div>
        </Panel>
        <Panel title="Saved state">
          <table class="w-full text-ew-fs-2">
            <tbody>
              <tr class="h-8 border-b border-ew-border">
                <th scope="row" class="w-40 text-left font-normal text-ew-2">Identity</th>
                <td class="text-ew-text">{{ view.state.identity }}</td>
              </tr>
              <tr class="h-8 border-b border-ew-border">
                <th scope="row" class="w-40 text-left font-normal text-ew-2">Saved</th>
                <td>
                  <StateChip :variant="view.state.save.variant">{{
                    view.state.save.text
                  }}</StateChip>
                </td>
              </tr>
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel title="Families">
        <table class="w-full text-ew-fs-2">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>Family</TableHead>
              <TableHead align="right" class="pl-4">Queued</TableHead>
              <TableHead class="pl-4">Gated</TableHead>
              <TableHead class="pl-4">Next slot</TableHead>
              <TableHead align="right" class="pl-4">Refused by the site</TableHead>
              <TableHead align="right" class="pl-4">Spent elsewhere</TableHead>
              <TableHead class="pl-4">Spend</TableHead>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in view.families"
              :key="row.family"
              class="h-8 border-b border-ew-border"
            >
              <td class="text-ew-text">{{ row.family }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.queued }}</td>
              <td class="pl-4 text-ew-2">{{ row.gated }}</td>
              <td class="pl-4 text-ew-2">{{ row.nextSlot }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.tooMany }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.foreign }}</td>
              <td class="pl-4 text-ew-2">
                <span v-if="row.spend.length === 0">{{ MISSING }}</span>
                <span v-else class="flex flex-wrap gap-x-4">
                  <span v-for="part in row.spend" :key="part" class="whitespace-nowrap">{{
                    part
                  }}</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </Panel>

      <Panel title="Windows">
        <table class="w-full text-ew-fs-2">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>Family</TableHead>
              <TableHead class="pl-4">Rule</TableHead>
              <TableHead class="pl-4">Window</TableHead>
              <TableHead align="right" class="pl-4">Used</TableHead>
              <TableHead align="right" class="pl-4">Background max</TableHead>
              <TableHead align="right" class="pl-4">Left</TableHead>
              <TableHead class="pl-4 w-48">Load</TableHead>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in view.windows"
              :key="`${row.family}-${String(i)}`"
              class="h-8 border-b border-ew-border"
            >
              <td class="text-ew-text">{{ row.family }}</td>
              <td class="pl-4 text-ew-2">{{ row.rule === '' ? MISSING : row.rule }}</td>
              <td class="pl-4 text-ew-2">{{ row.window }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.usedMax }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.backgroundMax }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.left }}</td>
              <td class="pl-4"><Meter :pct="row.pct" :tone="row.tone" /></td>
            </tr>
          </tbody>
        </table>
      </Panel>

      <Panel v-if="others.length > 0 || othersFailure !== null" title="Other identities">
        <p v-if="othersFailure !== null" class="text-ew-fs-2 text-ew-2">
          not read: {{ othersFailure }}
        </p>
        <table v-else class="w-full text-ew-fs-2" aria-label="other identities">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>Identity</TableHead>
              <TableHead align="right" class="pl-4">Background searches</TableHead>
              <TableHead class="pl-4">Gated</TableHead>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in others" :key="row.id" class="h-8 border-b border-ew-border">
              <td class="text-ew-text">{{ row.id }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.background }}</td>
              <td class="pl-4 text-ew-2">{{ row.gated }}</td>
            </tr>
          </tbody>
        </table>
      </Panel>

      <Panel title="Stopped requests">
        <p v-if="view.stops.kind === 'empty'" class="text-ew-fs-2 text-ew-2">
          {{ view.stops.text }}
        </p>
        <table v-else class="w-full text-ew-fs-2" aria-label="stopped requests">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>Family</TableHead>
              <TableHead class="pl-4">Origin or track</TableHead>
              <TableHead class="pl-4">State</TableHead>
              <TableHead class="pl-4">Opens</TableHead>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in view.stops.rows"
              :key="`${row.family}-${row.scope}`"
              class="h-8 border-b border-ew-border"
            >
              <td class="text-ew-text">{{ row.family }}</td>
              <td class="pl-4 text-ew-2">{{ row.scope }}</td>
              <td class="pl-4">
                <StateChip :variant="row.state.variant">{{ row.state.text }}</StateChip>
              </td>
              <td class="pl-4 tabular-nums text-ew-2">{{ row.opens }}</td>
            </tr>
          </tbody>
        </table>
      </Panel>

      <Panel title="Incidents">
        <p v-if="view.incidents.kind === 'empty'" class="text-ew-fs-2 text-ew-2">
          {{ view.incidents.text }}
        </p>
        <table v-else class="w-full text-ew-fs-2">
          <thead>
            <tr class="h-8 border-b border-ew-border text-left text-ew-2">
              <TableHead>At</TableHead>
              <TableHead class="pl-4">Kind</TableHead>
              <TableHead class="pl-4">Family</TableHead>
              <TableHead class="pl-4">Origin</TableHead>
              <TableHead align="right" class="pl-4">Gate</TableHead>
              <TableHead align="right" class="pl-4">Strikes</TableHead>
              <TableHead class="pl-4"><span class="sr-only">Copy</span></TableHead>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in view.incidents.rows"
              :key="`${row.traceId}-${String(i)}`"
              class="h-8 border-b border-ew-border"
            >
              <td class="tabular-nums text-ew-2">{{ row.at }}</td>
              <td class="pl-4">
                <StateChip :variant="row.kind.variant">{{ row.kind.text }}</StateChip>
              </td>
              <td class="pl-4 text-ew-text">{{ row.family }}</td>
              <td class="pl-4 text-ew-2">{{ row.origin }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.gate }}</td>
              <td class="pl-4 text-right tabular-nums">{{ row.strikes }}</td>
              <td class="pl-4 text-right">
                <CopyButton :text="row.traceId" :label="`copy the trace id ${row.traceId}`" />
              </td>
            </tr>
          </tbody>
        </table>
      </Panel>
    </template>
  </div>
</template>
