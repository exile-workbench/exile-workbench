<script setup lang="ts">
// RangeSlider (S15c R33): a two-thumb range over Reka UI's Slider and two typed fields, ported from the pricer's stash `ui/RangeSlider.vue`. The arithmetic is `slider.ts`.
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui';
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import { Input } from '../input/index.ts';
import {
  dragThumb,
  groupedText,
  keyMove,
  pressThumb,
  stepFor,
  thumbMove,
  typedRange,
} from './slider.ts';

const props = defineProps<{
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  label: string;
  /** The end of the track is not known yet: an upper bound of Infinity is none, and no typed value is too high. */
  open?: boolean;
}>();
const model = defineModel<[number, number]>({ required: true });

type Field = 'lo' | 'hi';

const track = computed(() => ({ min: props.min, max: props.max }));
const stepOf = computed(() => props.step ?? stepFor(props.max, { integer: props.integer }));
const texts = ref<Record<Field, string>>({
  lo: groupedText(model.value[0]),
  hi: groupedText(model.value[1]),
});
const bad = ref<{ readonly which: Field; readonly why: string } | null>(null);
const whyId = useId();
// The thumbs' pair: no upper bound stands at the track's end.
const onTrack = computed((): [number, number] => [
  Math.min(model.value[0], props.max),
  Math.min(model.value[1], props.max),
]);
const fromTrack = ([lo, hi]: [number, number]): void => {
  model.value = [lo, props.open && hi >= props.max ? Number.POSITIVE_INFINITY : hi];
};
const FIELDS: readonly { readonly which: Field; readonly name: string }[] = [
  { which: 'lo', name: 'minimum' },
  { which: 'hi', name: 'maximum' },
] as const;

// The pair this control last wrote: its own echo is not an outside write.
const written = ref<readonly [number, number] | null>(null);

// An outside write (a reset, a new ceiling) mirrors by value into the field it changed: the other may be half typed.
watch(
  () => [model.value[0], model.value[1]] as const,
  ([lo, hi], old) => {
    const echo = written.value?.[0] === lo && written.value[1] === hi;
    if ((old[0] === lo && old[1] === hi) || echo) {
      return;
    }
    texts.value = {
      lo: old[0] === lo ? texts.value.lo : groupedText(lo),
      hi: old[1] === hi ? texts.value.hi : groupedText(hi),
    };
    bad.value = null;
  },
);

/** Blur or Enter in `edited`: the typed pair becomes the model, or its field says why it does not. */
const settle = (edited: Field): void => {
  const r = typedRange(texts.value, {
    ...track.value,
    open: props.open,
    edited,
    last: model.value,
  });
  bad.value = r.bad;
  if (r.bad === null) {
    texts.value = { lo: groupedText(r.lo), hi: groupedText(r.hi) };
  }
  if (r.lo !== model.value[0] || r.hi !== model.value[1]) {
    written.value = [r.lo, r.hi];
    model.value = [r.lo, r.hi];
  }
};

// A typed field's name, its refusal and its two commits: blur, and Enter.
const fieldAttrs = ({ which, name }: (typeof FIELDS)[number]) => ({
  ariaLabel: `${props.label} ${name}, typed`,
  ...(which === 'hi' && props.open ? { placeholder: 'any' } : {}),
  ...(bad.value?.which === which ? { 'aria-invalid': 'true', 'aria-describedby': whyId } : {}),
  onBlur: (): void => {
    settle(which);
  },
  onKeydown: (event: KeyboardEvent): void => {
    if (event.key === 'Enter') {
      settle(which);
    }
  },
});

const root = useTemplateRef<HTMLElement>('root');
// Which thumb a key or a press is for, named in the capture phase before Reka writes.
const active = ref<0 | 1>(0);
const pressX = ref<number | null>(null);
const thumbs = (): HTMLElement[] => [
  ...(root.value?.querySelectorAll<HTMLElement>('[role=slider]') ?? []),
];

// Home, End, PageUp and PageDown move the focused thumb here: Reka puts Home and End on the first and last index.
const onKey = (event: KeyboardEvent): void => {
  const hit = thumbs().findIndex((t) => event.target instanceof Node && t.contains(event.target));
  if (hit !== 0 && hit !== 1) {
    return;
  }
  active.value = hit;
  const next = keyMove(
    onTrack.value,
    { active: active.value, key: event.key },
    { ...track.value, step: stepOf.value },
  );
  if (next !== null) {
    event.preventDefault();
    event.stopPropagation();
    fromTrack(next);
  }
};

// A press takes the thumb by the thumbs' centres; inside both boxes the first move decides.
const onPress = (event: PointerEvent): void => {
  pressX.value = null;
  const boxes = thumbs().map((t) => t.getBoundingClientRect());
  const [a, b] = boxes;
  if (a === undefined || b === undefined) {
    return;
  }
  const picked = pressThumb(
    event.clientX,
    [a.left + a.width / 2, b.left + b.width / 2],
    a.width / 2,
  );
  if (picked === null) {
    pressX.value = event.clientX;
  } else {
    active.value = picked;
  }
};
const onMove = (event: PointerEvent): void => {
  if (pressX.value === null) {
    return;
  }
  const picked = dragThumb(event.clientX - pressX.value);
  if (picked !== null) {
    active.value = picked;
    pressX.value = null;
  }
};

const onSlide = (value: number[] | undefined): void => {
  if (value === undefined || value.length === 0 || pressX.value !== null) {
    return;
  }
  fromTrack(thumbMove(onTrack.value, value, { ...track.value, active: active.value }));
};
</script>

<template>
  <div ref="root" class="flex min-w-0 flex-col gap-2">
    <span class="text-ew-fs-1 text-ew-2">{{ props.label }}</span>
    <div
      class="min-w-0"
      @keydown.capture="onKey"
      @pointerdown.capture="onPress"
      @pointermove.capture="onMove"
    >
      <SliderRoot
        :model-value="onTrack"
        :min="props.min"
        :max="props.max"
        :step="stepOf"
        class="relative flex h-6 w-full touch-none items-center select-none"
        @update:model-value="onSlide"
      >
        <SliderTrack class="relative h-1 grow rounded-full bg-ew-control">
          <SliderRange class="absolute h-full rounded-full bg-ew-accent" />
        </SliderTrack>
        <SliderThumb
          v-for="field in FIELDS"
          :key="field.which"
          v-bind="{ 'aria-label': `${props.label} ${field.name}` }"
          class="block size-4 rounded-full after:absolute after:-inset-1 border border-ew-border-int bg-ew-text focus-visible:outline-2 focus-visible:outline-ew-accent"
        />
      </SliderRoot>
    </div>
    <div class="flex min-w-0 flex-col gap-1">
      <div class="flex min-w-0 items-center gap-2">
        <template v-for="field in FIELDS" :key="field.which">
          <span v-if="field.which === 'hi'" class="text-ew-2">–</span>
          <Input
            v-model="texts[field.which]"
            v-bind="fieldAttrs(field)"
            :name="`${props.label}-${field.which}`"
            :class="['w-28 tabular-nums', bad?.which === field.which ? 'border-ew-neg' : '']"
          />
        </template>
      </div>
      <span aria-live="polite" class="contain-inline-size text-ew-fs-1 text-ew-neg empty:hidden"
        ><span v-if="bad !== null" :id="whyId">{{ bad.why }}</span></span
      >
    </div>
  </div>
</template>
