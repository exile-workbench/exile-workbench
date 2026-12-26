<script setup lang="ts">
// The PoE2 league field (S16 R19): a select over GGG's league ids in their order, the stored value added when not listed, a plain input when the list failed.
import { Input } from '@exile-workbench/ui/components/input';
import { Select, type SelectOption } from '@exile-workbench/ui/components/select';
import { computed } from 'vue';

const props = defineProps<{
  /** GGG's ids in GGG's order, null when the list failed, 'trade-off' when trade is off and no list was read (D-S16-X11). */
  leagues: readonly string[] | null | 'trade-off';
  label: string;
}>();
const model = defineModel<string>({ required: true });

const TRADE_OFF_HINT =
  'a list to pick from comes here from the trade site once your e-mail is saved and the daemon has restarted';

const options = computed((): readonly SelectOption[] => {
  const ids = props.leagues === null || props.leagues === 'trade-off' ? [] : props.leagues;
  const listed = model.value === '' || ids.includes(model.value) ? ids : [...ids, model.value];
  return listed.map((id) => ({ value: id, label: id }));
});
</script>

<template>
  <template v-if="props.leagues === 'trade-off'">
    <Input v-model="model" v-bind="{ ariaLabel: props.label }" />
    <span class="text-ew-3">{{ TRADE_OFF_HINT }}</span>
  </template>
  <Input v-else-if="props.leagues === null" v-model="model" v-bind="{ ariaLabel: props.label }" />
  <Select v-else v-model="model" :options="options" v-bind="{ ariaLabel: props.label }" />
</template>
