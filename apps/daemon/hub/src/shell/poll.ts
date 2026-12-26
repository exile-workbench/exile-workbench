// usePoll (S14 HS5, R33): a read every `ms` while the tab is visible. Never at mount (the screen reads once itself), no timer while hidden, one tick when shown again, gone on unmount and for good on stopAll.
import { onMounted, onUnmounted } from 'vue';

type Poll = { readonly stop: () => void };

// Every live poll of the page, so the shell's Stop ends them all (R26).
const live = new Set<Poll>();
const stopped = { all: false };

/** Ends every poll of the page for good: the daemon was stopped. */
export const stopAll = (): void => {
  stopped.all = true;
  for (const poll of [...live]) {
    poll.stop();
  }
};

export const usePoll = (read: () => void, ms: number): void => {
  const timer: { id: number | undefined } = { id: undefined };
  const disarm = (): void => {
    if (timer.id !== undefined) {
      window.clearTimeout(timer.id);
      timer.id = undefined;
    }
  };
  const arm = (): void => {
    disarm();
    if (stopped.all || document.hidden) {
      return;
    }
    timer.id = window.setTimeout(() => {
      timer.id = undefined;
      read();
      arm();
    }, ms);
  };
  const onVisibility = (): void => {
    if (document.hidden) {
      disarm();
      return;
    }
    if (!stopped.all) {
      read();
      arm();
    }
  };
  const poll: Poll = {
    stop: () => {
      disarm();
      document.removeEventListener('visibilitychange', onVisibility);
      live.delete(poll);
    },
  };
  onMounted(() => {
    if (stopped.all) {
      return;
    }
    live.add(poll);
    document.addEventListener('visibilitychange', onVisibility);
    arm();
  });
  onUnmounted(poll.stop);
};
