<script setup lang="ts">
// Badge (S14 HS6): shadcn-vue's badge on Reka UI's Primitive, the six variants from the kit's recipes.
import { Primitive, type PrimitiveProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';
import { badgeVariants, type BadgeVariants } from '../../recipes.ts';

type Props = PrimitiveProps & {
  variant?: NonNullable<BadgeVariants['variant']>;
  class?: HTMLAttributes['class'];
};

const props = withDefaults(defineProps<Props>(), {
  as: 'span',
  variant: 'default',
  class: undefined,
});
</script>

<template>
  <Primitive
    :as="props.as"
    :as-child="props.asChild"
    :class="cn(badgeVariants({ variant: props.variant }), props.class)"
  >
    <slot />
  </Primitive>
</template>
