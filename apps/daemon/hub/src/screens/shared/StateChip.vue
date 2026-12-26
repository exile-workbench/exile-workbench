<script setup lang="ts">
// StateChip: a state in a table's cell or a row of facts: the kit's Badge for a state that says something, plain text for a quiet one, so it starts where its column does.
import { Badge } from '@exile-workbench/ui/components/badge';
import type { WordChip } from './job-words.ts';

const props = defineProps<{ variant: WordChip['variant'] | 'default' }>();
</script>

<template>
  <span v-if="props.variant === 'muted'" class="text-ew-2"><slot /></span>
  <Badge v-else :variant="props.variant" class="text-left whitespace-normal"><slot /></Badge>
</template>
