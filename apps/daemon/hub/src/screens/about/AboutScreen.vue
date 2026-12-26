<script setup lang="ts">
// The About screen (S15a R25, R2, R3): GET /status at mount and on resync, one panel of rows, a failed read as the panel's banner over the last answer.
import type { HubGame } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { computed, ref } from 'vue';
import { nowMs } from '../../adapters/clock.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import { fmtDateTime } from '../../shell/time.ts';
import { readToken } from '../../shell/token.ts';
import ShortText from '../shared/ShortText.vue';
import { useStatusRead } from '../shared/status-read.ts';
import { aboutRows } from './about-view.ts';
import { ABSENT_TEXT, pageRuntime, pairExtension, type PairShown } from './pair-extension.ts';

const props = defineProps<{ game: HubGame; query: Readonly<Record<string, string>> }>();

const { last, failure, inFlight, asOf, fail, start } = useStatusRead();

const rows = computed(() =>
  aboutRows(last.value?.status ?? null, window.location.origin, props.game),
);

// The pair row (S32 R6): one send at a time, the outcome and its time; with no chrome.runtime on the page the absence shows before any click.
const pairing = ref(false);
const paired = ref<PairShown | null>(null);
const pairText = computed(() => {
  if (pairing.value) {
    return 'Waiting for the extension';
  }
  return paired.value?.text ?? (pageRuntime() === undefined ? ABSENT_TEXT : '');
});

const pair = async (): Promise<void> => {
  if (pairing.value) {
    return;
  }
  pairing.value = true;
  try {
    paired.value = await pairExtension({
      runtime: pageRuntime(),
      token: () => readToken(document),
      clock: {
        setTimer: (run, ms) => window.setTimeout(run, ms),
        clearTimer: (id) => {
          window.clearTimeout(id);
        },
        nowMs,
      },
    });
  } finally {
    pairing.value = false;
  }
};
</script>

<template>
  <div class="flex w-full flex-col gap-4">
    <Panel title="About">
      <template #actions>
        <Badge v-if="asOf !== null" variant="warn">{{ asOf }}</Badge>
      </template>
      <ReadFailed
        v-if="failure !== null"
        :reason="failure"
        :busy="inFlight"
        class="mb-3"
        @retry="start"
      />
      <table class="w-full text-ew-fs-2">
        <tbody>
          <tr v-for="row in rows" :key="row.label" class="h-8 border-b border-ew-border">
            <th scope="row" class="w-48 text-left font-normal text-ew-2">{{ row.label }}</th>
            <td class="text-ew-text">
              <ShortText
                v-if="row.whole !== undefined"
                :text="row.value"
                :whole="row.whole"
                :label="`copy the whole ${row.label.toLowerCase()}`"
              />
              <template v-else>{{ row.value }}</template>
            </td>
          </tr>
          <tr class="h-8 border-b border-ew-border">
            <th scope="row" class="w-48 text-left font-normal text-ew-2">Browser extension</th>
            <td class="text-ew-text">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5">
                <Button variant="outline" :disabled="pairing" @click="pair().catch(fail)">
                  Pair<span class="sr-only"> the browser extension</span>
                </Button>
                <span role="status" :class="paired !== null && !paired.ok ? 'text-ew-warn' : ''">
                  {{ pairText }}
                </span>
                <time v-if="paired !== null && !pairing" class="tabular-nums text-ew-2">
                  {{ fmtDateTime(paired.atMs) }}
                </time>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </Panel>
  </div>
</template>
