<script setup lang="ts">
// A job row's worker switch (S15a R27, R26): the stored switch in the job's settings section of the row's game, one PUT /settings/<owner> per press under the screen's hold of that owner, the note of what is missing while pending, a refusal as a banner with the switch at the stored value.
import {
  SettingsPutAnswerSchema,
  type SettingsSection,
  type WorkerRow,
} from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Switch } from '@exile-workbench/ui/components/switch';
import { computed, ref } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { jobName } from '../shared/job-words.ts';
import { switchBody, switchNote, switchOf } from './switch-view.ts';

const props = defineProps<{
  owner: string;
  section: SettingsSection;
  /** The `trade` section: the leagues a job may lack. */
  trade: SettingsSection | undefined;
  row: WorkerRow;
  disabled: boolean;
  /** Runs the write unless another switch of that section is being written; it answers whether the section was written. */
  hold: (send: () => Promise<boolean>) => Promise<void>;
}>();

const deps = useHubDeps();
const failure = ref<string | null>(null);

const state = computed(() => switchOf(props.section, props.row));
const note = computed(() =>
  state.value === null ? null : switchNote(state.value, props.row, props.trade),
);

const write = async (next: { readonly on: boolean }): Promise<void> =>
  props.hold(async () => {
    const r = await deps.read(
      `/settings/${encodeURIComponent(props.owner)}`,
      SettingsPutAnswerSchema,
      { method: 'PUT', body: switchBody(props.section, props.row, next) },
    );
    failure.value = r.kind === 'ok' ? null : readErrorText(r);
    return r.kind === 'ok';
  });

// The switch shows the stored state: a press writes it, the next GET /settings moves it.
const checked = computed({
  get: () => state.value?.on ?? false,
  set: (on) => {
    if (props.disabled || state.value === null) {
      return;
    }
    write({ on }).catch((error: unknown) => {
      failure.value = error instanceof Error ? error.message : String(error);
    });
  },
});
</script>

<template>
  <div v-if="state !== null" class="flex flex-col items-start gap-1">
    <div class="flex items-center gap-2">
      <Switch
        v-model="checked"
        :busy="props.disabled"
        v-bind="{ ariaLabel: `${jobName(props.row.name, props.row.game)} on` }"
      />
      <Badge v-if="note !== null" variant="warn" class="text-left whitespace-normal">{{
        note
      }}</Badge>
    </div>
    <Banner v-if="failure !== null" kind="error" :text="failure" />
  </div>
</template>
