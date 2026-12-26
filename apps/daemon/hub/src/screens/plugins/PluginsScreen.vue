<script setup lang="ts">
// PluginsScreen (S48 R12, R21): every found plugin with its state, why, its data folder and an Enable or Disable control that writes the `plugins` section; an Enable shows the trust text first; a written change offers the restart, a POST /restart the overlay's supervisor answers by starting the daemon again; a safe start says why with the control that clears it.
import { SettingsAnswerSchema, SettingsPutAnswerSchema } from '@exile-workbench/contracts';
import {
  PluginsAnswerSchema,
  type PluginRow,
  type PluginsSettings,
} from '@exile-workbench/contracts/plugins';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { Panel } from '@exile-workbench/ui/components/panel';
import { TableHead } from '@exile-workbench/ui/components/table-head';
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useHubDeps } from '../../shell/deps.ts';
import CopyButton from '../shared/CopyButton.vue';
import StateChip from '../shared/StateChip.vue';
import { fmtDateTime } from '../../shell/time.ts';
import {
  cleared,
  isEnabled,
  pathParts,
  pluginsFolder,
  RESTART_TEXT,
  RESTART_TIP,
  RESTARTING_TEXT,
  sectionOf,
  shortFolder,
  slotNotes,
  STATE_CHIP,
  switchable,
  TRUST_TEXT,
  withEnabled,
  withoutEnabled,
} from './plugins-view.ts';

const deps = useHubDeps();
const rows = ref<readonly PluginRow[]>([]);
const dataDir = ref<string | null>(null);
const section = ref<PluginsSettings>({ enabled: {}, safeStart: null, crashed: {} });
const failure = ref<string | null>(null);
// none: nothing to apply; needed: a written change waits for a restart; asked: POST /restart answered, the reconnect clears it.
const restart = ref<'none' | 'needed' | 'asked'>('none');
const asking = ref<PluginRow | null>(null);
const trust = useTemplateRef<HTMLDialogElement>('trust');

const safeStartAt = computed(() => {
  const at = section.value.safeStart?.atUtc;
  return at === undefined ? null : fmtDateTime(Date.parse(at));
});
const noPlugins = computed(() => rows.value.some((row) => row.error === '--no-plugins'));

const load = async (): Promise<void> => {
  const [plugins, settings] = await Promise.all([
    deps.read('/v1/plugins', PluginsAnswerSchema),
    deps.read('/settings', SettingsAnswerSchema),
  ]);
  failure.value = plugins.kind === 'ok' ? null : readErrorText(plugins);
  rows.value = plugins.kind === 'ok' ? plugins.value.plugins : [];
  dataDir.value = plugins.kind === 'ok' ? plugins.value.dataDir : null;
  if (settings.kind === 'ok') {
    section.value = sectionOf(settings.value);
  }
};

const write = async (next: PluginsSettings): Promise<void> => {
  const answer = await deps.read('/settings/plugins', SettingsPutAnswerSchema, {
    method: 'PUT',
    body: next,
  });
  if (answer.kind === 'ok') {
    section.value = next;
    restart.value = 'needed';
    failure.value = null;
    return;
  }
  failure.value = readErrorText(answer);
};

const onFault = (error: unknown): void => {
  failure.value = error instanceof Error ? error.message : String(error);
};

const ask = (row: PluginRow): void => {
  asking.value = row;
  trust.value?.showModal();
};
const closeTrust = (): void => {
  trust.value?.close();
  asking.value = null;
};
const confirm = (): void => {
  const row = asking.value;
  closeTrust();
  if (row !== null) {
    write(withEnabled(section.value, row)).catch(onFault);
  }
};
// R2, AC19: a changed version loads with its notice until the user confirms it.
const confirmVersion = (row: PluginRow): void => {
  write(withEnabled(section.value, row)).catch(onFault);
};
const disable = (row: PluginRow): void => {
  write(withoutEnabled(section.value, row.name)).catch(onFault);
};
const folderOf = (row: PluginRow): string =>
  dataDir.value === null ? row.dataDir : shortFolder(dataDir.value, row.dataDir);

const clearSafeStart = (): void => {
  write(cleared(section.value)).catch(onFault);
};

const restartDaemon = async (): Promise<void> => {
  restart.value = 'asked';
  // As the Stop button sends POST /shutdown: the answer is { ok: true } or a refusal.
  const answer = await deps.fetch('/restart', { method: 'POST' });
  if (answer.kind !== 'ok') {
    restart.value = 'needed';
    failure.value = readErrorText(answer);
  }
};

// A reconnect after an asked restart is the new daemon: the change applied.
const offResync = deps.onResync(() => {
  if (restart.value === 'asked') {
    restart.value = 'none';
  }
  load().catch(onFault);
});
onMounted(() => {
  load().catch(onFault);
});
onUnmounted(offResync);
</script>

<template>
  <Panel title="Plugins">
    <template #actions>
      <Badge v-if="restart === 'needed'" variant="warn">{{ RESTART_TEXT }}</Badge>
      <Button
        v-if="restart === 'needed'"
        variant="outline"
        v-bind="{ title: RESTART_TIP }"
        @click="restartDaemon().catch(onFault)"
      >
        Restart
      </Button>
      <Badge v-if="restart === 'asked'" variant="default">{{ RESTARTING_TEXT }}</Badge>
    </template>
    <div class="flex flex-col gap-3">
      <Banner v-if="failure !== null" kind="error" :text="failure" />
      <div v-if="safeStartAt !== null" class="flex items-center gap-3">
        <Banner
          kind="warn"
          :text="`Safe start: no plugin was loaded after a crash at ${safeStartAt}.`"
          class="flex-1"
        />
        <Button variant="outline" @click="clearSafeStart">Clear safe start</Button>
      </div>
      <Banner
        v-if="noPlugins"
        kind="info"
        text="The daemon was started with --no-plugins: no plugin was loaded."
      />
      <p v-if="rows.length === 0" class="text-ew-2">
        No plugins found.
        <template v-if="pluginsFolder(dataDir) !== null">
          Put a plugin folder in
          <span class="text-ew-text">
            <template v-for="(part, i) in pathParts(pluginsFolder(dataDir) ?? '')" :key="i">
              <span class="whitespace-nowrap">{{ part }}</span
              ><wbr />
            </template>
          </span>
        </template>
      </p>
      <table v-else class="w-full border-collapse text-left text-ew-fs-2">
        <thead>
          <tr class="h-8">
            <TableHead class="pr-3">Plugin</TableHead>
            <TableHead class="pr-3">State</TableHead>
            <TableHead class="pr-3">Why</TableHead>
            <TableHead class="pr-3">Data folder</TableHead>
            <TableHead><span class="sr-only">Action</span></TableHead>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.name" class="border-t border-ew-border">
            <td class="py-2 pr-3">
              <span class="block font-medium whitespace-nowrap">{{ row.name }}</span>
              <span v-if="row.version !== null" class="block text-ew-3">{{ row.version }}</span>
            </td>
            <td class="py-2 pr-3">
              <StateChip :variant="STATE_CHIP[row.state]">{{ row.state }}</StateChip>
            </td>
            <td class="min-w-32 py-2 pr-3 text-ew-2">
              <span v-if="row.error !== null">{{ row.error }}</span>
              <span v-if="row.notice !== null" class="block">{{ row.notice }}</span>
              <span v-for="note in slotNotes(row)" :key="note" class="block">{{ note }}</span>
            </td>
            <td class="min-w-32 py-2 pr-3 text-ew-2">
              <span class="flex items-center gap-2">
                <span :title="row.dataDir">
                  <template v-for="(part, i) in pathParts(folderOf(row))" :key="i">
                    <span class="whitespace-nowrap">{{ part }}</span
                    ><wbr />
                  </template>
                </span>
                <CopyButton
                  :text="row.dataDir"
                  :label="`copy the data folder path of ${row.name}`"
                />
              </span>
            </td>
            <td class="py-2 text-right">
              <template v-if="switchable(row)">
                <Button
                  v-if="row.notice !== null && isEnabled(section, row.name)"
                  variant="ghost"
                  @click="confirmVersion(row)"
                >
                  Confirm
                </Button>
                <Button v-if="isEnabled(section, row.name)" variant="outline" @click="disable(row)">
                  Disable
                </Button>
                <Button v-else @click="ask(row)">Enable</Button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <dialog
      ref="trust"
      aria-labelledby="plugin-trust-title"
      class="m-auto max-w-lg rounded-md border border-ew-border bg-ew-panel p-4 text-ew-text backdrop:bg-black/60"
      @cancel="closeTrust"
    >
      <h2 id="plugin-trust-title" class="mb-2 text-ew-fs-3 font-medium">
        Enable {{ asking?.name ?? '' }}?
      </h2>
      <p class="mb-3">{{ TRUST_TEXT }}</p>
      <dl class="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-ew-fs-2">
        <dt class="text-ew-3">Plugin</dt>
        <dd>{{ asking?.name ?? '' }}</dd>
        <dt class="text-ew-3">Version</dt>
        <dd>{{ asking?.version ?? '' }}</dd>
        <dt class="text-ew-3">Data folder</dt>
        <dd class="whitespace-nowrap" :title="asking?.dataDir">
          {{ asking === null ? '' : folderOf(asking) }}
        </dd>
      </dl>
      <div class="flex justify-end gap-2">
        <Button variant="outline" @click="closeTrust">Cancel</Button>
        <Button @click="confirm">Enable</Button>
      </div>
    </dialog>
  </Panel>
</template>
