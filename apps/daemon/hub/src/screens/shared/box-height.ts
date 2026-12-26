// useBoxHeight: a long table's scroll box ends where the window does, so the page and the table never scroll one inside the other; never less than 3 rows' worth and never more than its content.
import { computed, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue';

const LEAST_PX = 120;
// The panel's and the page's own padding under the box.
const BELOW_PX = 40;

export const useBoxHeight = (
  box: Readonly<Ref<HTMLElement | null>>,
  content: () => number,
): ComputedRef<number> => {
  const room = ref(window.innerHeight);
  const measure = (): void => {
    const top = box.value?.getBoundingClientRect().top;
    if (top !== undefined) {
      room.value = Math.floor(window.innerHeight - (top + window.scrollY) - BELOW_PX);
    }
  };
  // A box its first rows bring is measured before it is painted.
  watch(box, measure, { flush: 'post' });
  // What stands over the box changes the page's height: a banner, a wrapped control row, the box itself on its first rows.
  const observer = new ResizeObserver(measure);
  onMounted(() => {
    measure();
    observer.observe(document.body);
    window.addEventListener('resize', measure);
  });
  onUnmounted(() => {
    observer.disconnect();
    window.removeEventListener('resize', measure);
  });
  return computed(() => Math.min(content(), Math.max(LEAST_PX, room.value)));
};
