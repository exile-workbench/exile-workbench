<script lang="ts">
import { importAgain } from './plugin-panel.ts';

// ADR-0013, S48 R18: the overlay's one computed import, of a URL overlay main serves after its hash check. One for the
// page, as the browser's memory of failed imports is.
const importModule = importAgain(async (url) => import(/* @vite-ignore */ url));
</script>

<script setup lang="ts">
// The `ew-plugin-panel` host (S48 D-S48-6, R14, ADR-0013): lists the ready plugin panels of the game through main and
// mounts each module in its own card. A module whose import or mount throws shows one sentence and its raw error in its
// card only. The list is read again when main says the daemon is (re)connected, the one moment its plugins can change,
// and on a new item after a failure; a panel already drawn stays as it is.
import { ensurePanelStyle } from '@exile-workbench/price-panel/panel-style';
import { nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue';
import { mainOriginFetch } from '../poe2-panel/poe2-adapter.ts';
import { panelHost } from '../poe2-panel/quick/quick-config.ts';
import {
  failureText,
  listPanels,
  mountPanel,
  panelKey,
  type ListedPanel,
  type PanelDeps,
} from './plugin-panel.ts';

// `item`: the price window's item, a new object per press; only its change is read.
const props = defineProps<{ game: 'poe1' | 'poe2'; item?: object; deps?: PanelDeps }>();

ensurePanelStyle(globalThis.document);

const ownOrigin = (): PanelDeps => ({
  fetch: mainOriginFetch,
  importModule,
  timeout: (ms) => AbortSignal.timeout(ms),
  onDaemonReady: (listener) => panelHost()?.onDaemonReady?.(listener) ?? (() => undefined),
});
const deps = props.deps ?? ownOrigin();

const FAILED_TEXT =
  'This panel could not be opened: check the item again, or restart Exile Workbench.';

const panels = ref<ListedPanel[]>([]);
const failures = reactive(new Map<string, string>());
const boxes = shallowRef(new Map<string, HTMLElement>());
/** The panels drawn or being drawn, each ended when its box goes. */
const drawn = shallowRef(new Map<string, AbortController>());
/** The last read answered; the number of the read that owns the list. */
const listedOk = ref(false);
const runs = ref(0);

const keepBox = (key: string, element: unknown): void => {
  if (element instanceof HTMLElement) {
    boxes.value.set(key, element);
  } else {
    boxes.value.delete(key);
    drawn.value.get(key)?.abort();
    drawn.value.delete(key);
    failures.delete(key);
  }
};

const draw = async (panel: ListedPanel): Promise<void> => {
  const key = panelKey(panel);
  const box = boxes.value.get(key);
  if (box === undefined || drawn.value.has(key)) {
    return;
  }
  const gone = new AbortController();
  drawn.value.set(key, gone);
  box.replaceChildren();
  failures.delete(key);
  await mountPanel(box, panel, { game: props.game, deps, left: gone.signal }).catch(
    (error: unknown) => {
      if (!gone.signal.aborted) {
        drawn.value.delete(key);
        failures.set(key, failureText(error));
      }
    },
  );
};

const read = async (): Promise<void> => {
  runs.value += 1;
  const run = runs.value;
  const listed = await listPanels(props.game, deps);
  // A later read, or the unmount, owns the list now.
  if (run !== runs.value) {
    return;
  }
  listedOk.value = listed.ok;
  if (!listed.ok) {
    return;
  }
  panels.value = listed.value;
  await nextTick();
  await Promise.all(listed.value.map(draw));
};

// `read` turns every failure into a state of its own: nothing is left to catch.
const readAgain = (): void => {
  read().catch(() => undefined);
};
const stopReady = deps.onDaemonReady(readAgain);
watch(
  () => props.item,
  () => {
    if (!listedOk.value || failures.size > 0) {
      readAgain();
    }
  },
);
onMounted(read);
onUnmounted(() => {
  runs.value += 1;
  stopReady();
});
</script>

<template>
  <div v-if="panels.length > 0" class="ew-plugin-panels ew-ui">
    <div class="flex flex-col gap-2">
      <section
        v-for="panel in panels"
        :key="panelKey(panel)"
        class="ew-plugin-panel flex min-w-0 flex-col rounded-lg border border-border bg-card text-sm text-card-foreground [overflow-wrap:anywhere]"
      >
        <h3
          class="ew-plugin-panel-title m-0 border-b border-border px-3 py-2 text-ew-fs-2 font-medium"
        >
          {{ panel.title }}
        </h3>
        <div
          v-if="failures.has(panelKey(panel))"
          class="ew-plugin-panel-error flex flex-col gap-1 p-3"
          role="alert"
        >
          <p class="m-0">{{ FAILED_TEXT }}</p>
          <p
            class="ew-plugin-panel-detail m-0 max-h-[25vh] select-text overflow-y-auto text-xs text-muted-foreground"
          >
            {{ failures.get(panelKey(panel)) }}
          </p>
        </div>
        <div
          v-show="!failures.has(panelKey(panel))"
          :ref="(element) => keepBox(panelKey(panel), element)"
          class="ew-plugin-panel-body min-w-0 p-3"
        />
      </section>
    </div>
  </div>
</template>
