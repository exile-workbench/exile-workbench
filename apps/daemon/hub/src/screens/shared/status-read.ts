// useStatusRead (S15a R2-R4): GET /status at mount, on resync and, with a period, on a poll, one read at a time; the last good answer stays while a failed read is named.
import { StatusSchema, type Status } from '@exile-workbench/contracts';
import { computed, onMounted, ref, type ComputedRef, type Ref } from 'vue';
import { nowMs } from '../../adapters/clock.ts';
import { readErrorText } from '../../shell/api.ts';
import { useResync } from '../../shell/bus.ts';
import { useHubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';
import { fmtClock } from '../../shell/time.ts';

type StatusRead = {
  /** The last good answer and when it was read. */
  readonly last: Ref<{ readonly status: Status; readonly readAt: number } | null>;
  readonly failure: Ref<string | null>;
  readonly inFlight: Ref<boolean>;
  /** The age of the answer on screen while the newest read failed. */
  readonly asOf: ComputedRef<string | null>;
  readonly fail: (error: unknown) => void;
  readonly start: () => void;
};

export const useStatusRead = (pollMs?: number): StatusRead => {
  const deps = useHubDeps();
  const last = ref<{ status: Status; readAt: number } | null>(null);
  const failure = ref<string | null>(null);
  const inFlight = ref(false);
  const read = async (): Promise<void> => {
    if (inFlight.value) {
      return;
    }
    inFlight.value = true;
    try {
      const r = await deps.read('/status', StatusSchema);
      if (r.kind === 'ok') {
        last.value = { status: r.value, readAt: nowMs() };
        failure.value = null;
      } else {
        failure.value = readErrorText(r);
      }
    } finally {
      inFlight.value = false;
    }
  };
  const fail = (error: unknown): void => {
    failure.value = error instanceof Error ? error.message : String(error);
  };
  const start = (): void => {
    read().catch(fail);
  };
  onMounted(start);
  useResync(start);
  if (pollMs !== undefined) {
    usePoll(start, pollMs);
  }
  const asOf = computed(() =>
    failure.value !== null && last.value !== null ? `as of ${fmtClock(last.value.readAt)}` : null,
  );
  return { last, failure, inFlight, asOf, fail, start };
};
