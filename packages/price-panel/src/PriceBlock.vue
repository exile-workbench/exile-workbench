<script setup lang="ts">
// The price block (S21 R22-R30, moved from panel/PricePanel.vue): draws the door's outcome in one ew-ui card, in this
// order: status, progress, shown, band, strip, details, steps, limits. The view comes from panel-state, never from the
// words of `error`; chips, strip, steps and the progress line come from the view model. A click on an amount copies it.
import type { ShownUnit } from '@exile-workbench/contracts';
import { badgeVariants, buttonVariants, cn } from '@exile-workbench/ui/recipes';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { DoorFetch } from './adapter.ts';
import { AMOUNT, COPY_TITLE } from './amount-recipe.ts';
import { limitLinesOf, useBankLimits, windowClock } from './limits.ts';
import CandidateList from './CandidateList.vue';
import ChipRow from './ChipRow.vue';
import DaemonLine from './DaemonLine.vue';
import MarketStrip from './MarketStrip.vue';
import PriceRows from './PriceRows.vue';
import StepList from './StepList.vue';
import { downLineOf, refusalOf, restartingOf, type Refusal } from './panel-state.ts';
import { ensurePanelStyle } from './panel-style.ts';
import type { DoorOutcome } from './price-door.ts';
import { chipsOf, isFloor, isStatusChip, withDaemonChip } from './view/chips.ts';
import { fewAsksLine } from './view/few-asks.ts';
import { answerOf, shownOf } from './view/model.ts';
import { moneyOf } from './view/money.ts';
import { progressLineOf } from './view/progress.ts';
import { stripOf } from './view/strip.ts';
import { countText } from './view/units.ts';
import { warningsOf } from './view/warnings.ts';

// `autoCopied`: the text the check's auto-copy wrote for this outcome. `limitsFetch`: main's fetch for the limit
// strip's `/ew/status` reads; absent = no strip. `converts`: the adapter's (S20 R33).
const props = defineProps<{
  outcome: DoorOutcome;
  autoCopied?: string | null;
  compact?: boolean;
  unitName: (unit: ShownUnit) => string;
  converts?: boolean;
  limitsFetch?: DoorFetch;
}>();
const emit = defineEmits<{ refresh: []; retry: []; pick: [name: string] }>();

ensurePanelStyle(globalThis.document);

const HTTP_TOO_MANY = 429;
const TICK_MS = 1000;
const REFRESH_TITLE = 'refresh: price this item again (spends searches)';

// The panel sheet is @scope (.ew-ui), whose rules skip the scope root itself: the card sits on a child of the root.
const CARD =
  'w-full bg-card text-card-foreground border border-border rounded-lg flex flex-col gap-2 text-sm [overflow-wrap:anywhere]';
// S20 R22: the details scroll in their own limit, so the headline and the reason stay in a low window.
const MORE = 'max-h-[25vh] overflow-y-auto';
// Why there is no price: the second thing read, so it stands out from the details under it.
const WHY = 'text-card-foreground';
const OUTLINE = buttonVariants({ variant: 'outline', size: 'default' });

const answer = computed(() => answerOf(props.outcome.reply));
const progress = computed(() => props.outcome.progress);
const shown = computed(() => shownOf(props.outcome.view, answer.value, progress.value));
const chips = computed(() =>
  withDaemonChip(chipsOf(props.outcome.view, answer.value, progress.value), {
    restarting: restartingOf(props.outcome.reply),
  }),
);
/** S20 R33: the amounts of the price's rows. */
const money = computed(() => {
  const from = props.converts ? { answer: answer.value, progress: progress.value } : null;
  return shown.value === null ? null : moneyOf(shown.value, from);
});
const strip = computed(() =>
  shown.value === null ? [] : stripOf(shown.value, props.unitName, money.value?.asks),
);
const steps = computed(() => (props.compact ? [] : (answer.value?.steps ?? [])));
const atLeast = computed(() => isFloor({ answer: answer.value, progress: progress.value }));
/** S20 R26: the price comes first, the facts about it under it. */
const factChips = computed(() => chips.value.filter((chip) => !isStatusChip(chip)));

const refusal = computed<Refusal | null>(() => {
  const reply = props.outcome.reply;
  return reply?.kind !== 'answer' || answer.value !== null ? null : refusalOf(reply.text);
});

const tooMany = computed(() => {
  const reply = props.outcome.reply;
  return reply?.kind === 'answer' && reply.httpStatus === HTTP_TOO_MANY;
});
const waitSec = computed<number | null>(() =>
  tooMany.value ? (refusal.value?.retryAfterSec ?? null) : null,
);

const warnings = computed(() => (answer.value === null ? [] : warningsOf(answer.value)));

const showRefused = computed(() => props.outcome.view === 'refused' && refusal.value !== null);

/** The details block renders only when one of its lines does (S20 R8). */
const hasDetails = computed(
  () =>
    (answer.value?.shown.info ?? null) !== null ||
    answer.value?.uniqueCandidates !== undefined ||
    warnings.value.length > 0 ||
    showRefused.value ||
    downLineOf(props.outcome.view, props.outcome.reply) !== null,
);

type CopyMark = { readonly kind: 'copied' | 'failed'; readonly text: string };
/** A click's mark; it belongs to the outcome it was made on and clears when a new one arrives. */
const clickMark = ref<CopyMark | null>(null);
// R28: the countdown counts its own 1000 ms ticks since the event arrived (the renderer's clock, D-S21-9); one interval
// of the limits' clock runs only while a wait is drawn (the progress's, or a 429's until its retryAfterSec), cleared by
// the next event, a new outcome or unmount. Watched before the limits, so a 429's last tick precedes their read.
const ticks = ref(0);
const tickId = ref<number | null>(null);
const clock = windowClock();
const stopTick = (): void => {
  if (tickId.value !== null) {
    clock.stop(tickId.value);
    tickId.value = null;
  }
};
const progressLine = computed(() =>
  props.outcome.view === 'running' && progress.value !== null
    ? progressLineOf(progress.value, 0, ticks.value * TICK_MS)
    : null,
);
/** A 429's wait counts down to the end of its retryAfterSec, then it is gone. */
const waitLeft = computed(() => Math.max(0, (waitSec.value ?? 0) - ticks.value));
const refusalWaits = (): boolean => waitLeft.value > 0;
/** S20 R20: a second ask can answer, and no wait is left before it. */
const canRetry = computed(() => {
  const { view } = props.outcome;
  const helps = view === 'fault' || (view === 'refused' && refusal.value?.line.retry === true);
  return helps && waitLeft.value === 0;
});
watch(
  () => props.outcome,
  (next) => {
    clickMark.value = null;
    stopTick();
    ticks.value = 0;
    if ((next.view === 'running' && (next.progress?.wait ?? null) !== null) || refusalWaits()) {
      tickId.value = clock.every(() => {
        ticks.value += 1;
        if (props.outcome.view !== 'running' && !refusalWaits()) {
          stopTick();
        }
      });
    }
  },
  { immediate: true },
);
onBeforeUnmount(stopTick);

// R29: the limit strip while running, or after a 429 until its retryAfterSec has passed: EE2 hides the window without
// unmounting it, so an open-ended 429 would read on behind a hidden window. Read once at once and once a second.
const limitsShown = (): boolean =>
  props.limitsFetch !== undefined && (props.outcome.view === 'running' || refusalWaits());
const limits = useBankLimits(limitsShown, {
  fetch: async (path, init) =>
    props.limitsFetch === undefined
      ? Promise.reject(new Error('no fetch for the limits'))
      : props.limitsFetch(path, init),
});
const limitLines = computed(() => (limits.value === null ? [] : limitLinesOf(limits.value)));

const copyMark = computed<CopyMark | null>(
  () =>
    clickMark.value ??
    (props.autoCopied === undefined || props.autoCopied === null
      ? null
      : { kind: 'copied', text: props.autoCopied }),
);

const copyMarkClass = computed(() =>
  copyMark.value === null
    ? ''
    : cn(
        badgeVariants({ variant: copyMark.value.kind === 'copied' ? 'pos' : 'danger' }),
        'ew-copy-mark',
        `ew-${copyMark.value.kind}`,
      ),
);

/** `unit`: the amount's own unit when it is not the shown block's (one in brackets, the similar items' band, D-173). */
const copy = (amount: number, unit?: ShownUnit): void => {
  const named = unit ?? shown.value?.unit;
  const text = `${String(amount)} ${named === undefined ? '' : props.unitName(named)}`;
  const on = props.outcome;
  clickMark.value = null;
  const mark = (kind: CopyMark['kind']): void => {
    if (props.outcome === on) {
      clickMark.value = { kind, text };
    }
  };
  // A missing clipboard throws inside the chain and is marked failed like a rejected write.
  void Promise.resolve()
    .then(async () => {
      await globalThis.navigator.clipboard.writeText(text);
    })
    .then(
      () => {
        mark('copied');
      },
      () => {
        mark('failed');
      },
    );
};
</script>

<template>
  <section :class="['ew-price-panel', `ew-view-${outcome.view}`, 'ew-ui']">
    <div v-if="outcome.view !== 'idle'" :class="cn(CARD, 'ew-card', compact ? 'p-2' : 'p-3')">
      <div class="ew-status flex flex-wrap items-center gap-1.5">
        <ChipRow :chips="chips.filter(isStatusChip)" />
        <span v-if="copyMark !== null && (shown?.price ?? null) === null" :class="copyMarkClass">
          {{ copyMark.kind === 'copied' ? `copied ${copyMark.text}` : 'copy failed' }}
        </span>
        <button
          v-if="outcome.canRefresh"
          :class="cn(OUTLINE, 'ew-refresh ml-auto')"
          :title="REFRESH_TITLE"
          @click="emit('refresh')"
        >
          <i class="fas fa-rotate-right" aria-hidden="true"></i>refresh
        </button>
        <button
          v-else-if="canRetry"
          :class="cn(OUTLINE, 'ew-retry ml-auto')"
          @click="emit('retry')"
        >
          Try again
        </button>
      </div>

      <div
        v-if="progressLine !== null && (progressLine.search !== null || progressLine.wait !== null)"
        class="ew-progress flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground"
      >
        <span v-if="progressLine.search !== null" class="ew-search">{{ progressLine.search }}</span>
        <span v-if="progressLine.wait !== null" class="ew-wait-trade text-ew-warn">{{
          progressLine.wait
        }}</span>
      </div>

      <PriceRows
        v-if="money !== null"
        :money="money"
        :stack-size="shown?.stack?.size ?? null"
        :at-least="atLeast"
        :unit-name="unitName"
        @copy="copy"
      >
        <span v-if="copyMark !== null" :class="copyMarkClass">
          {{ copyMark.kind === 'copied' ? `copied ${copyMark.text}` : 'copy failed' }}
        </span>
      </PriceRows>

      <div v-if="factChips.length > 0" class="ew-facts flex flex-wrap items-center gap-1.5">
        <ChipRow :chips="factChips" />
      </div>

      <MarketStrip v-if="strip.length > 0" :cells="strip" />

      <div
        v-if="hasDetails"
        class="ew-details flex flex-col gap-1.5 border-t border-border pt-2 text-xs text-muted-foreground"
      >
        <div
          v-if="answer !== null && answer.shown.info !== null"
          class="ew-info flex flex-col gap-0.5"
        >
          <!-- D-173: a thin anchor names its identical listings and the similar items' market, never a range of the asks. -->
          <template v-if="answer.shown.info.asks !== undefined">
            <div class="ew-info-asks tabular-nums">
              {{ `${countText(answer.shown.info.asks.length, 'identical listing')}:` }}
              <template v-for="(ask, i) in answer.shown.info.asks" :key="i"
                ><span v-if="i > 0">, </span
                ><button
                  :class="['ew-amount ew-info-ask', AMOUNT]"
                  :title="COPY_TITLE"
                  @click="copy(ask)"
                >
                  {{ ask }}
                </button></template
              >{{ ` ${unitName(answer.shown.unit)}` }}
            </div>
            <div class="ew-info-similar tabular-nums">
              similar items:
              <button
                :class="['ew-amount ew-info-similar-low', AMOUNT]"
                :title="COPY_TITLE"
                @click="copy(answer.shown.info.low, answer.shown.info.unit)"
              >
                {{ answer.shown.info.low }}
              </button>
              –
              <button
                :class="['ew-amount ew-info-similar-high', AMOUNT]"
                :title="COPY_TITLE"
                @click="copy(answer.shown.info.high, answer.shown.info.unit)"
              >
                {{ answer.shown.info.high }}</button
              >{{ ` ${unitName(answer.shown.info.unit ?? answer.shown.unit)}` }}
            </div>
          </template>
          <div v-else class="flex items-baseline gap-1">
            <div class="ew-info-range tabular-nums">
              <button
                :class="['ew-amount ew-info-low', AMOUNT]"
                :title="COPY_TITLE"
                @click="copy(answer.shown.info.low)"
              >
                {{ answer.shown.info.low }}
              </button>
              <template v-if="answer.shown.info.low !== answer.shown.info.high"> – </template>
              <button
                v-if="answer.shown.info.low !== answer.shown.info.high"
                :class="['ew-amount ew-info-high', AMOUNT]"
                :title="COPY_TITLE"
                @click="copy(answer.shown.info.high)"
              >
                {{ answer.shown.info.high }}
              </button>
            </div>
            <span
              v-if="answer.shown.price === null"
              class="ew-unit text-base text-muted-foreground"
            >
              {{ ` ${unitName(answer.shown.unit)}` }}
            </span>
          </div>
          <p :class="['ew-reason m-0', WHY]">{{ answer.shown.info.reason }}</p>
        </div>
        <CandidateList
          v-if="answer?.uniqueCandidates !== undefined"
          :class="MORE"
          :answer="answer"
          :unit-name="unitName"
          @pick="(name) => emit('pick', name)"
        />
        <p
          v-if="showRefused && refusal !== null"
          :class="['ew-refused m-0', WHY]"
          v-bind="refusal.line.title === undefined ? {} : { title: refusal.line.title }"
        >
          {{ refusal.line.text }}
        </p>
        <span v-if="waitLeft > 0" class="ew-wait tabular-nums"> wait {{ waitLeft }} s </span>
        <p
          v-if="showRefused && refusal !== null"
          :class="['ew-refused-detail m-0 select-text text-xs text-muted-foreground', MORE]"
        >
          {{ refusal.detail }}
        </p>
        <DaemonLine :outcome="outcome" />
        <p v-if="answer?.fewAsks !== undefined" :class="['ew-few-asks m-0 tabular-nums', WHY]">
          {{ fewAsksLine(answer.fewAsks, unitName) }}
        </p>
        <ul
          v-if="warnings.length > 0"
          :class="['ew-warnings m-0 flex list-none flex-col gap-0.5 p-0', MORE]"
        >
          <li v-for="(warning, i) in warnings" :key="i">{{ warning }}</li>
        </ul>
      </div>

      <StepList v-if="answer !== null && steps.length > 0" :steps="steps" :spend="answer.spend" />

      <div
        v-if="limitLines.length > 0"
        class="ew-limits flex flex-col gap-0.5 text-xs tabular-nums"
      >
        <span
          v-for="(line, i) in limitLines"
          :key="i"
          :class="['ew-limit', line.waiting ? 'text-ew-warn' : 'text-muted-foreground']"
          >{{ line.text }}</span
        >
      </div>
    </div>
  </section>
</template>
