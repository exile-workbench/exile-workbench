<script setup lang="ts">
// PluginPage (S48 R13, R31, R32): one page of a plugin mounted in a host element, in its own screen or in a slot of a built-in one; a page that fails shows its line here and nowhere else, with Retry. A daemon that does not answer is said as that, and the page opens at the next hello. One that was left before it settled shows nothing.
import { StatusSchema } from '@exile-workbench/contracts';
import type { PluginView } from '@exile-workbench/contracts/plugins';
import { Banner } from '@exile-workbench/ui/components/banner';
import { Button } from '@exile-workbench/ui/components/button';
import { onMounted, ref, useTemplateRef } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import ReadFailed from '../../shell/ReadFailed.vue';
import {
  failedLine,
  hubApiFor,
  mountPluginPage,
  usePageLoader,
  usePageTries,
  type PageAnswer,
} from './plugin-host.ts';

const props = defineProps<{
  name: string;
  page: () => Promise<PageAnswer>;
  /** R31: what a slot hands its view. Absent = the plugin's own screen. */
  view?: PluginView;
}>();

/** Why no page stands: `mends` when the daemon did not tell or serve it, which the next hello may, not when the page itself broke. */
type Trouble = {
  readonly kind: 'unread' | 'failed';
  readonly text: string;
  readonly mends: boolean;
};

const deps = useHubDeps();
const load = usePageLoader();
const host = useTemplateRef<HTMLElement>('host');
const trouble = ref<Trouble | null>(null);
const busy = ref(false);
const helloMeanwhile = ref(false);
const nextTry = usePageTries();

const unread = (text: string): Trouble => ({ kind: 'unread', text, mends: true });
// A page fails the same way whether it is broken or nobody is there to serve it.
const failed = async (why: unknown, o: { readonly mends: boolean }): Promise<Trouble> => {
  const status = await deps.read('/status', StatusSchema);
  return status.kind === 'down'
    ? unread(readErrorText(status))
    : { kind: 'failed', text: failedLine(why), mends: o.mends };
};

const open = async (left: AbortSignal): Promise<Trouble | null> => {
  // Asked anew after each wait: the component may be gone by then.
  const gone = (): boolean => left.aborted;
  const page = await props.page();
  if (gone()) {
    return null;
  }
  if (page.kind === 'unread') {
    return unread(page.reason);
  }
  if (page.kind === 'none') {
    return {
      kind: 'failed',
      text: failedLine('the daemon serves no page for it'),
      mends: true,
    };
  }
  const got = await load(page.url).then(
    (module) => ({ ok: true, module }) as const,
    (error: unknown) => ({ ok: false, error }) as const,
  );
  const element = host.value;
  if (gone() || element === null) {
    return null;
  }
  if (!got.ok) {
    return failed(got.error, { mends: true });
  }
  // From here the place is the page's, however long its mount takes.
  trouble.value = null;
  element.replaceChildren();
  const broken = await mountPluginPage(got.module, {
    element,
    api: hubApiFor(props.name, deps, left),
    view: props.view,
    left,
  });
  return broken === null || gone() ? null : failed(broken, { mends: false });
};

const start = (): void => {
  const left = nextTry();
  busy.value = true;
  helloMeanwhile.value = false;
  const settle = (next: Trouble | null): void => {
    if (left.aborted) {
      return;
    }
    trouble.value = next;
    busy.value = false;
    if (helloMeanwhile.value && next?.mends === true) {
      start();
    }
  };
  open(left).then(settle, (error: unknown) => {
    settle({ kind: 'failed', text: failedLine(error), mends: false });
  });
};
onMounted(start);
useResync(() => {
  if (busy.value) {
    helloMeanwhile.value = true;
  } else if (trouble.value?.mends === true) {
    start();
  }
});
</script>

<template>
  <section class="flex flex-col gap-3" :aria-label="props.name">
    <ReadFailed
      v-if="trouble?.kind === 'unread'"
      :reason="trouble.text"
      :busy="busy"
      @retry="start"
    />
    <div v-else-if="trouble !== null" class="flex items-center gap-2">
      <Banner kind="error" :text="trouble.text" class="flex-1" />
      <Button variant="outline" :busy="busy" @click="start">Retry</Button>
    </div>
    <div ref="host" />
  </section>
</template>
