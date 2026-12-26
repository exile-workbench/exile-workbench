<script setup lang="ts">
// Button (S14 HS6): shadcn-vue's button on Reka UI's Primitive, variants from the kit's recipes. Busy, it takes no press and keeps the keyboard focus, which a disabled one loses; a held Enter presses once. `disabled`, `type` and `click` are declared so a strict-template caller can use them.
import { Primitive, type PrimitiveProps } from 'reka-ui';
import { computed, type HTMLAttributes } from 'vue';
import { cn } from '../../lib/cn.ts';
import { buttonVariants, type ButtonVariants } from '../../recipes.ts';

type Props = PrimitiveProps & {
  variant?: NonNullable<ButtonVariants['variant']>;
  size?: NonNullable<ButtonVariants['size']>;
  disabled?: boolean;
  /** Its last press is still being worked on. */
  busy?: boolean;
  type?: 'button' | 'submit';
  class?: HTMLAttributes['class'];
};

const props = withDefaults(defineProps<Props>(), {
  as: 'button',
  variant: 'default',
  size: 'default',
  disabled: false,
  busy: false,
  type: 'button',
  class: undefined,
});
const emit = defineEmits<{ click: [event: MouseEvent] }>();

// A native button gets type and disabled, any other tag (as="a") neither. The click is re-emitted.
const onClick = (event: MouseEvent): void => {
  if (props.busy) {
    event.preventDefault();
    return;
  }
  emit('click', event);
};
// The browser presses again on every repeat of a held Enter; a held Space it presses once, on release.
const onKeydown = (event: KeyboardEvent): void => {
  if (event.repeat && event.key === 'Enter') {
    event.preventDefault();
  }
};
const native = computed(() => ({
  ...(props.as === 'button' ? { type: props.type, disabled: props.disabled } : {}),
  ...(props.busy ? { 'aria-disabled': 'true' as const } : {}),
  onClick,
  onKeydown,
}));
</script>

<template>
  <Primitive
    :as="props.as"
    :as-child="props.asChild"
    v-bind="native"
    :class="cn(buttonVariants({ variant: props.variant, size: props.size }), props.class)"
  >
    <slot />
  </Primitive>
</template>
