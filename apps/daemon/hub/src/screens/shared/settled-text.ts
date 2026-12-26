// useSettledText (S15a R18, S15c R23): a search field's text over a filter kept in the address: the filter takes it without the spaces round it once the typing rests, and the field follows the filter when the address moves (Back, a nav link).
import { onUnmounted, ref, watch, type Ref } from 'vue';

const REST_MS = 300;

/** The parser of a search key: no spaces round it, so a blank one is none, and no longer than its route takes. */
export const searchText =
  (longest: number) =>
  (text: string): string =>
    text.trim().slice(0, longest).trimEnd();

export const useSettledText = (field: {
  readonly filter: Ref<string>;
  /** 0 for a filter that sends no request: it takes each keystroke at once. */
  readonly restMs?: number;
}): {
  readonly typed: Ref<string>;
  /** Both at once, with no rest. */
  readonly set: (text: string) => void;
} => {
  const { filter, restMs = REST_MS } = field;
  const typed = ref(filter.value);
  const timer = ref<number | undefined>(undefined);
  watch(typed, (next) => {
    window.clearTimeout(timer.value);
    const text = next.trim();
    if (text === filter.value) {
      return;
    }
    if (restMs === 0) {
      filter.value = text;
      return;
    }
    timer.value = window.setTimeout(() => {
      filter.value = text;
    }, restMs);
  });
  watch(filter, (next) => {
    window.clearTimeout(timer.value);
    // Its own write is no outside one: the space being typed stays.
    if (typed.value.trim() !== next) {
      typed.value = next;
    }
  });
  onUnmounted(() => {
    window.clearTimeout(timer.value);
  });
  return {
    typed,
    set: (text) => {
      window.clearTimeout(timer.value);
      filter.value = text;
      typed.value = text;
    },
  };
};
