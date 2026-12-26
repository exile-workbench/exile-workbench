<script setup lang="ts">
// One settings section as a panel (S16 R17 to R20): a field per schema property, one Save while the panel changed and every edit passes its bounds, the saved and restart chips, a refusal in the panel's banner.
import { SettingsPutAnswerSchema, type SettingsSection } from '@exile-workbench/contracts';
import { Badge } from '@exile-workbench/ui/components/badge';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { Input } from '@exile-workbench/ui/components/input';
import { Panel } from '@exile-workbench/ui/components/panel';
import { Select } from '@exile-workbench/ui/components/select';
import { Switch } from '@exile-workbench/ui/components/switch';
import { ToggleGroup, ToggleGroupItem } from '@exile-workbench/ui/components/toggle-group';
import { computed, ref } from 'vue';
import { readErrorText } from '../shell/api.ts';
import { useHubDeps } from '../shell/deps.ts';
import { fmtClock } from '../shell/time.ts';
import { bodyOf, formOf, invalidOf, rowsOf, type Field } from './form.ts';
import { labelOf, titleOf } from './labels.ts';
import LeagueField from './LeagueField.vue';

const props = defineProps<{
  section: SettingsSection;
  /** GGG's league ids for `trade.poe2League`, null when the list failed, 'trade-off' when none was read (D-S16-X11). */
  leagues: readonly string[] | null | 'trade-off';
  /** The wall clock in ms, the page's one (main.ts hands it in). */
  nowMs: () => number;
}>();

const NO_ACCOUNT_CHIP = 'no own account: your listings count in bands, shop-watch sends nothing';
const NO_ACCOUNT_HINT =
  'your PoE account name, as Name#1234, the account of the POESESSID the daemon holds. The overlay reads it from GGG at its start, a name typed here wins';

const deps = useHubDeps();
const edits = ref(new Map<string, unknown>());
const savedAt = ref<number | null>(null);
const restart = ref(false);
const refusal = ref<string | null>(null);
const saving = ref(false);

const fields = computed(() => formOf(props.section.schema, props.section.value));

const rows = computed(() => rowsOf(fields.value));

const valueOf = (field: Field): unknown =>
  edits.value.has(field.key) ? edits.value.get(field.key) : field.value;

const set = (field: Field, value: unknown): void => {
  const next = new Map(edits.value);
  next.set(field.key, value);
  edits.value = next;
};

const labelFor = (field: Field): { label: string; hint?: string } =>
  labelOf(props.section.name, field.path);

const isLeague = (field: Field): boolean =>
  props.section.name === 'trade' && field.key === 'poe2League';

const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

// A type="number" input hands a number through v-model, an emptied one a string.
const setNumber = (field: Field, text: string | number): void => {
  set(field, String(text).trim() === '' ? Number.NaN : Number(text));
};

const setItem = (field: Field, index: number, text: string): void => {
  const next = listOf(valueOf(field));
  next[index] = text;
  set(field, next);
};

const addItem = (field: Field): void => {
  set(field, [...listOf(valueOf(field)), '']);
};

const removeItem = (field: Field, index: number): void => {
  set(
    field,
    listOf(valueOf(field)).filter((_, at) => at !== index),
  );
};

// A key absent from the file holds nothing, as null.
const isHeld = (field: Field): boolean => (valueOf(field) ?? null) !== null;

// The switch is on while the field holds a value. Turned on, it starts at its stored value, else its default, else empty.
const setHeld = (field: Extract<Field, { kind: 'nullable' }>, next: { held: boolean }): void => {
  const back = field.stored ?? field.default ?? (field.inner.kind === 'number' ? 0 : '');
  set(field, next.held ? back : null);
};

const innerOf = (field: Field): Field | null => (field.kind === 'nullable' ? field.inner : null);

const issues = computed(() =>
  rows.value
    .filter(({ field }) => edits.value.has(field.key))
    .flatMap(({ field }) => {
      const issue = invalidOf(field, valueOf(field));
      return issue === null ? [] : [{ key: field.key, issue }];
    }),
);
const issueOf = (field: Field): string | null =>
  issues.value.find((entry) => entry.key === field.key)?.issue ?? null;

const changed = computed(() => edits.value.size > 0);
const canSave = computed(() => changed.value && issues.value.length === 0 && !saving.value);

const ownAccountsEmpty = computed(() => {
  if (props.section.name !== 'trade') {
    return false;
  }
  const value = props.section.value;
  const stored =
    typeof value === 'object' && value !== null && 'ownAccounts' in value
      ? value.ownAccounts
      : undefined;
  return listOf(stored).length === 0;
});

const save = async (): Promise<void> => {
  saving.value = true;
  const body = bodyOf(fields.value, edits.value);
  const answer = await deps.read(`/settings/${props.section.name}`, SettingsPutAnswerSchema, {
    method: 'PUT',
    body,
  });
  saving.value = false;
  if (answer.kind === 'ok') {
    savedAt.value = props.nowMs();
    restart.value = answer.value.restartNeeded;
    refusal.value = null;
    edits.value = new Map();
    return;
  }
  const details = answer.kind === 'refused' ? answer.error?.details : undefined;
  refusal.value =
    answer.kind === 'refused' && answer.status === 400 && details?.['path'] !== undefined
      ? `${details['path']}: ${details['issue'] ?? 'invalid'}`
      : readErrorText(answer);
};

const onSave = (): void => {
  save().catch((error: unknown) => {
    saving.value = false;
    refusal.value = error instanceof Error ? error.message : String(error);
  });
};
</script>

<template>
  <Panel :title="titleOf(props.section.name)">
    <template #actions>
      <Badge v-if="savedAt !== null" variant="pos">saved {{ fmtClock(savedAt) }}</Badge>
      <Badge v-if="savedAt !== null && restart" variant="loud">
        applies after the daemon restarts
      </Badge>
      <Button :disabled="!canSave" @click="onSave">Save</Button>
    </template>
    <Banner v-if="refusal !== null" kind="error" :text="refusal" class="mb-3" />
    <div v-if="ownAccountsEmpty" class="mb-3 flex flex-col gap-1">
      <Badge variant="loud">{{ NO_ACCOUNT_CHIP }}</Badge>
      <p class="text-ew-2">{{ NO_ACCOUNT_HINT }}</p>
    </div>
    <div class="flex flex-col gap-3">
      <div
        v-for="{ field, depth } in rows"
        :key="field.key"
        class="flex flex-col gap-1"
        :style="{ paddingLeft: `${String(depth * 16)}px` }"
      >
        <span class="text-ew-fs-2 font-medium">{{ labelFor(field).label }}</span>
        <span v-if="labelFor(field).hint !== undefined" class="text-ew-3">{{
          labelFor(field).hint
        }}</span>
        <template v-if="field.kind === 'group'" />
        <LeagueField
          v-else-if="isLeague(field)"
          :model-value="textOf(valueOf(field))"
          :leagues="props.leagues"
          :label="labelFor(field).label"
          @update:model-value="set(field, $event)"
        />
        <Switch
          v-else-if="field.kind === 'switch'"
          :model-value="valueOf(field) === true"
          v-bind="{ ariaLabel: labelFor(field).label }"
          @update:model-value="set(field, $event)"
        />
        <ToggleGroup
          v-else-if="field.kind === 'toggle'"
          :model-value="textOf(valueOf(field))"
          v-bind="{ ariaLabel: labelFor(field).label }"
          @update:model-value="set(field, $event)"
        >
          <ToggleGroupItem v-for="option in field.options" :key="option" :value="option">
            {{ option }}
          </ToggleGroupItem>
        </ToggleGroup>
        <Select
          v-else-if="field.kind === 'select'"
          :model-value="textOf(valueOf(field))"
          :options="field.options.map((option) => ({ value: option, label: option }))"
          v-bind="{ ariaLabel: labelFor(field).label }"
          @update:model-value="set(field, $event)"
        />
        <Input
          v-else-if="field.kind === 'text'"
          :model-value="textOf(valueOf(field))"
          v-bind="{ ariaLabel: labelFor(field).label }"
          @update:model-value="set(field, $event)"
        />
        <Input
          v-else-if="field.kind === 'number'"
          type="number"
          :model-value="textOf(valueOf(field))"
          v-bind="{ ariaLabel: labelFor(field).label }"
          @update:model-value="setNumber(field, $event)"
        />
        <div v-else-if="field.kind === 'nullable'" class="flex items-center gap-2">
          <Switch
            :model-value="isHeld(field)"
            v-bind="{ ariaLabel: `${labelFor(field).label}: set` }"
            @update:model-value="setHeld(field, { held: $event })"
          />
          <span v-if="!isHeld(field)" class="text-ew-2">none</span>
          <Input
            v-if="isHeld(field) && innerOf(field)?.kind === 'number'"
            type="number"
            :model-value="textOf(valueOf(field))"
            v-bind="{ ariaLabel: labelFor(field).label }"
            @update:model-value="setNumber(field, $event)"
          />
          <Input
            v-else-if="isHeld(field)"
            :model-value="textOf(valueOf(field))"
            v-bind="{ ariaLabel: labelFor(field).label }"
            @update:model-value="set(field, $event)"
          />
        </div>
        <div v-else-if="field.kind === 'list'" class="flex flex-col gap-1">
          <div
            v-for="(item, index) in listOf(valueOf(field))"
            :key="index"
            class="flex items-center gap-2"
          >
            <Input
              :model-value="item"
              v-bind="{ ariaLabel: `${labelFor(field).label} ${String(index + 1)}` }"
              @update:model-value="setItem(field, index, $event)"
            />
            <Button variant="ghost" @click="removeItem(field, index)">remove</Button>
          </div>
          <Button variant="ghost" class="self-start" @click="addItem(field)">add</Button>
        </div>
        <div v-else class="flex flex-col gap-1">
          <pre class="text-ew-fs-1 text-ew-2">{{ JSON.stringify(valueOf(field) ?? null) }}</pre>
          <span class="text-ew-3">edit settings.json</span>
        </div>
        <span v-if="issueOf(field) !== null" class="text-ew-warn">{{ issueOf(field) }}</span>
      </div>
    </div>
  </Panel>
</template>
