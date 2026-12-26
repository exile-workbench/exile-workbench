<script setup lang="ts">
// The Status screen (S15a R2, R3, R6-R10): GET /status at mount, per 5000 ms and on resync, one read at a time, five panels over the last good answer, a failed read as a banner with the as-of Badge.
import type { HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@exile-workbench/ui/components/tooltip';
import { computed } from 'vue';
import ReadFailed from '../../shell/ReadFailed.vue';
import ReadPending from '../../shell/ReadPending.vue';
import ShortText from '../shared/ShortText.vue';
import StateChip from '../shared/StateChip.vue';
import { useStatusRead } from '../shared/status-read.ts';
import { MISSING } from '../shared/text.ts';
import {
  degradedCount,
  moduleRows,
  statusRows,
  storeRows,
  tradeRows,
  workerRows,
} from './status-view.ts';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const POLL_MS = 5000;

const { last, failure, inFlight, asOf, start } = useStatusRead(POLL_MS);

const view = computed(() => {
  const at = last.value;
  if (at === null) {
    return null;
  }
  const s = at.status;
  return {
    daemon: statusRows(s, at.readAt, props.game),
    modules: moduleRows(s),
    workers: workerRows(s, at.readAt),
    degraded: degradedCount(s),
    store: storeRows(s, props.game),
    trade: tradeRows(s, at.readAt, props.game),
  };
});
</script>

<template>
  <TooltipProvider>
    <div class="flex w-full flex-col gap-4">
      <div v-if="failure !== null" class="flex items-center gap-3">
        <ReadFailed class="min-w-0 flex-1" :reason="failure" :busy="inFlight" @retry="start" />
        <Badge v-if="asOf !== null" variant="warn">{{ asOf }}</Badge>
      </div>
      <ReadPending v-if="view === null && failure === null" />
      <template v-if="view !== null">
        <div class="grid w-full grid-cols-1 gap-4 xl:grid-cols-2">
          <Panel title="Daemon">
            <table class="w-full text-ew-fs-2">
              <tbody>
                <tr
                  v-for="row in view.daemon"
                  :key="row.label"
                  class="h-8 border-b border-ew-border"
                >
                  <th scope="row" class="w-40 text-left font-normal text-ew-2">{{ row.label }}</th>
                  <td class="text-ew-text">
                    <StateChip v-if="row.variant !== null" :variant="row.variant">{{
                      row.value
                    }}</StateChip>
                    <ShortText
                      v-else-if="row.whole !== undefined"
                      :text="row.value"
                      :whole="row.whole"
                      label="copy the whole revision"
                    />
                    <span v-else>{{ row.value }}</span>
                    <span v-if="row.note !== undefined" class="ml-2 text-ew-2">{{ row.note }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </Panel>

          <Panel title="Store">
            <p v-if="view.store.kind === 'empty'" class="text-ew-fs-2 text-ew-2">
              {{ view.store.text }}
            </p>
            <table v-else class="w-full text-ew-fs-2">
              <tbody>
                <tr
                  v-for="row in view.store.rows"
                  :key="row.label"
                  class="h-8 border-b border-ew-border"
                >
                  <th scope="row" class="w-40 text-left font-normal text-ew-2">{{ row.label }}</th>
                  <td class="text-ew-text tabular-nums">
                    <Tooltip v-if="row.tip !== undefined">
                      <TooltipTrigger as-child>
                        <span tabindex="0"
                          ><StateChip :variant="row.variant ?? 'muted'">{{
                            row.value
                          }}</StateChip></span
                        >
                      </TooltipTrigger>
                      <TooltipContent>{{ row.tip }}</TooltipContent>
                    </Tooltip>
                    <StateChip v-else-if="row.variant !== null" :variant="row.variant">{{
                      row.value
                    }}</StateChip>
                    <ShortText
                      v-else-if="row.whole !== undefined"
                      :text="row.value"
                      :whole="row.whole"
                      label="copy the store's path"
                    />
                    <span v-else>{{ row.value }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </Panel>
        </div>

        <Panel title="Modules">
          <template #actions>
            <Badge v-if="view.modules.head !== null" variant="danger">{{
              view.modules.head
            }}</Badge>
          </template>
          <table class="w-full text-ew-fs-2">
            <thead>
              <tr class="h-8 border-b border-ew-border text-left text-ew-2">
                <TableHead>Module</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Error</TableHead>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in view.modules.rows"
                :key="row.name"
                class="h-8 border-b border-ew-border"
              >
                <td class="text-ew-text">{{ row.name }}</td>
                <td>
                  <StateChip :variant="row.state.variant">{{ row.state.text }}</StateChip>
                </td>
                <td class="text-ew-2">{{ row.error }}</td>
              </tr>
            </tbody>
          </table>
        </Panel>

        <Panel title="Jobs">
          <template #actions>
            <Badge v-if="view.degraded > 0" variant="danger">{{ view.degraded }} failing</Badge>
          </template>
          <p v-if="view.workers.length === 0" class="text-ew-fs-2 text-ew-2">
            no jobs in this answer
          </p>
          <table v-else class="w-full text-ew-fs-2">
            <thead>
              <tr class="h-8 border-b border-ew-border text-left text-ew-2">
                <TableHead>Job</TableHead>
                <TableHead>Switch</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead>Last outcome</TableHead>
                <TableHead>Health</TableHead>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in view.workers" :key="row.id" class="h-8 border-b border-ew-border">
                <td class="whitespace-nowrap text-ew-text" :title="row.id">{{ row.name }}</td>
                <td class="text-ew-2">{{ row.on }}</td>
                <td class="text-ew-2">
                  <Tooltip v-if="row.lastRunTip !== null">
                    <TooltipTrigger as-child>
                      <span tabindex="0">{{ row.lastRun }}</span>
                    </TooltipTrigger>
                    <TooltipContent>{{ row.lastRunTip }}</TooltipContent>
                  </Tooltip>
                  <span v-else>{{ row.lastRun }}</span>
                </td>
                <td>
                  <StateChip v-if="row.outcome !== null" :variant="row.outcome.variant">{{
                    row.outcome.text
                  }}</StateChip>
                  <span v-else class="text-ew-2">{{ MISSING }}</span>
                </td>
                <td>
                  <StateChip :variant="row.health.variant">{{ row.health.text }}</StateChip>
                </td>
              </tr>
            </tbody>
          </table>
        </Panel>

        <Panel title="Trade and data">
          <div class="grid w-full grid-cols-1 gap-4 xl:grid-cols-2">
            <div>
              <p v-if="view.trade.budget.kind === 'empty'" class="text-ew-fs-2 text-ew-2">
                {{ view.trade.budget.text }}
              </p>
              <table class="w-full text-ew-fs-2">
                <tbody>
                  <template v-if="view.trade.budget.kind === 'rows'">
                    <tr
                      v-for="row in view.trade.budget.rows"
                      :key="row.label"
                      class="h-8 border-b border-ew-border"
                    >
                      <th scope="row" class="w-40 text-left font-normal text-ew-2">
                        {{ row.label }}
                      </th>
                      <td class="text-ew-text tabular-nums">
                        <StateChip v-if="row.variant !== null" :variant="row.variant">{{
                          row.value
                        }}</StateChip>
                        <span v-else>{{ row.value }}</span>
                      </td>
                    </tr>
                  </template>
                  <tr
                    v-for="row in view.trade.ages"
                    :key="row.label"
                    class="h-8 border-b border-ew-border"
                  >
                    <th scope="row" class="w-40 text-left font-normal text-ew-2">
                      {{ row.label }}
                    </th>
                    <td class="text-ew-text tabular-nums">{{ row.value }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div>
              <p v-if="view.trade.violations.kind === 'empty'" class="text-ew-fs-2 text-ew-2">
                {{ view.trade.violations.text }}
              </p>
              <table v-else class="w-full text-ew-fs-2">
                <thead>
                  <tr class="h-8 border-b border-ew-border text-left text-ew-2">
                    <TableHead>Schema</TableHead>
                    <TableHead align="right">Count</TableHead>
                    <TableHead>Last</TableHead>
                    <TableHead>Path</TableHead>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in view.trade.violations.rows"
                    :key="row.schema"
                    class="h-8 border-b border-ew-border"
                  >
                    <td class="text-ew-text">{{ row.schema }}</td>
                    <td class="text-right tabular-nums">{{ row.count }}</td>
                    <td class="text-ew-2">{{ row.ago }}</td>
                    <td class="font-mono text-ew-2">{{ row.path }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </Panel>
      </template>
    </div>
  </TooltipProvider>
</template>
