<script setup lang="ts">
// StoppedPage (S14 R26): what stands in the page's place after Stop daemon. It asks for the daemon every 2 s while the tab shows, and on Retry, and loads the page anew once one answers: the new daemon may be another version.
import { StatusSchema } from '@exile-workbench/contracts';
import { Button } from '@exile-workbench/ui/components/button';
import { onMounted, onUnmounted, ref } from 'vue';
import { useHubDeps } from './deps.ts';

const ASK_MS = 2000;
// The stopped daemon may answer while it closes; one still there this many asks later is a new one.
const CLOSING_ASKS = 5;

const deps = useHubDeps();
const asking = ref(false);
const asks = ref(0);
const gone = ref(false);
const timer = ref<number | undefined>(undefined);

const ask = async (): Promise<void> => {
  if (asking.value) {
    return;
  }
  asking.value = true;
  try {
    asks.value += 1;
    const answer = await deps.read('/status', StatusSchema);
    if (answer.kind === 'down') {
      gone.value = true;
    } else if (gone.value || asks.value > CLOSING_ASKS) {
      window.location.reload();
    }
  } finally {
    asking.value = false;
  }
};
const start = (): void => {
  ask().catch(() => {
    gone.value = true;
  });
};
onMounted(() => {
  timer.value = window.setInterval(() => {
    if (!document.hidden) {
      start();
    }
  }, ASK_MS);
});
onUnmounted(() => {
  window.clearInterval(timer.value);
});
</script>

<template>
  <main class="flex min-h-screen flex-col items-center justify-center gap-3 bg-ew-bg text-ew-text">
    <p>The daemon is stopped. The overlay starts it at its next start.</p>
    <p class="text-ew-fs-2 text-ew-2">This page opens again by itself then.</p>
    <Button variant="outline" @click="start">Retry</Button>
  </main>
</template>
