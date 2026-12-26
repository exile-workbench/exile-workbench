<script setup lang="ts">
// PluginScreen (S48 R13): one ready plugin's page in its own screen, imported from the hashed URL GET /v1/plugins names.
import type { HubGame } from '@exile-workbench/contracts';
import { PluginsAnswerSchema } from '@exile-workbench/contracts/plugins';
import { readErrorText } from '../../shell/api.ts';
import { useHubDeps } from '../../shell/deps.ts';
import type { PageAnswer } from './plugin-host.ts';
import PluginPage from './PluginPage.vue';

const props = defineProps<{
  name: string;
  game: HubGame;
  query: Readonly<Record<string, string>>;
}>();

const deps = useHubDeps();

const pageOf = async (): Promise<PageAnswer> => {
  const answer = await deps.read('/v1/plugins', PluginsAnswerSchema);
  if (answer.kind !== 'ok') {
    return { kind: 'unread', reason: readErrorText(answer) };
  }
  const url = answer.value.plugins.find((row) => row.name === props.name)?.hub?.page ?? null;
  return url === null ? { kind: 'none' } : { kind: 'page', url };
};
</script>

<template>
  <PluginPage :name="props.name" :page="pageOf" />
</template>
