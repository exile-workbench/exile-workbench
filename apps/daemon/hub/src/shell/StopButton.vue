<script setup lang="ts">
// StopButton (S14 R26, X63): it ends the whole daemon, and says so. The first click arms it for 3000 ms in the danger colour, the second inside that window, 400 ms on and no part of a double click or a held key, sends one POST /shutdown with the token. `{ ok: true }` emits stopped, any other outcome emits failed with its reason.
import { Button } from '@exile-workbench/ui/components/button';
import { onUnmounted, ref, shallowRef } from 'vue';
import { nowMs } from '../adapters/clock.ts';
import { readErrorText } from './api.ts';
import { useHubDeps } from './deps.ts';

const ARM_MS = 3000;
// A hand that double-clicks is faster than this.
const SURE_MS = 400;

const emit = defineEmits<{ stopped: []; failed: [reason: string] }>();
const deps = useHubDeps();
const armed = ref(false);
const sending = ref(false);
const armedAt = ref(0);
const timer = shallowRef<number | undefined>();

const disarm = (): void => {
  if (timer.value !== undefined) {
    window.clearTimeout(timer.value);
    timer.value = undefined;
  }
  armed.value = false;
};

const fail = (error: unknown): void => {
  emit('failed', error instanceof Error ? error.message : 'the stop request failed');
};

const isOk = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'ok' in body && body.ok === true;

const send = async (): Promise<void> => {
  sending.value = true;
  try {
    const answer = await deps.fetch('/shutdown', { method: 'POST' });
    if (answer.kind === 'ok' && isOk(answer.body)) {
      emit('stopped');
    } else {
      emit(
        'failed',
        answer.kind === 'ok' ? 'the daemon did not confirm the stop' : readErrorText(answer),
      );
    }
  } catch (error) {
    fail(error);
  } finally {
    sending.value = false;
  }
};

const click = (event: MouseEvent): void => {
  if (event.detail > 1) {
    return;
  }
  if (!armed.value) {
    armed.value = true;
    armedAt.value = nowMs();
    timer.value = window.setTimeout(disarm, ARM_MS);
    return;
  }
  if (nowMs() - armedAt.value < SURE_MS) {
    return;
  }
  disarm();
  send().catch(fail);
};

onUnmounted(disarm);
</script>

<template>
  <Button :variant="armed ? 'danger' : 'outline'" :busy="sending" @click="click">
    {{ sending ? 'Stopping' : armed ? 'Sure? click again' : 'Stop daemon' }}
  </Button>
</template>
