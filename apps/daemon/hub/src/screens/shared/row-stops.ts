// useRowStops (S15a R5, amended 20.12.2026): every `ew-stops` row under `root` is one Tab stop (a roving tabindex); Left and Right move inside the row, Up and Down to the same control of the next row.
import { onMounted, onUpdated, type Ref } from 'vue';

const ROW = '.ew-stops';
const CONTROL = 'button, a[href], [tabindex]';

const allControls = (row: Element): HTMLElement[] => [
  ...row.querySelectorAll<HTMLElement>(CONTROL),
];
const liveControls = (row: Element): HTMLElement[] =>
  allControls(row).filter((c) => !c.hasAttribute('disabled'));

const markStop = (row: Element, stop: HTMLElement | undefined): void => {
  for (const control of allControls(row)) {
    control.tabIndex = control === stop ? 0 : -1;
  }
};

const placeOf = (target: EventTarget | null) => {
  const control = target instanceof Element ? target.closest<HTMLElement>(CONTROL) : null;
  const row = control?.closest(ROW) ?? null;
  return control === null || row === null ? null : { control, row };
};

const STEPS = {
  ArrowLeft: { row: 0, control: -1 },
  ArrowRight: { row: 0, control: 1 },
  ArrowUp: { row: -1, control: 0 },
  ArrowDown: { row: 1, control: 0 },
} as const;
const isStep = (key: string): key is keyof typeof STEPS => Object.hasOwn(STEPS, key);

export const useRowStops = (
  root: Readonly<Ref<HTMLElement | null>>,
): {
  readonly onFocusin: (event: FocusEvent) => void;
  readonly onKeydown: (event: KeyboardEvent) => void;
} => {
  // Each row's current stop: the control last focused, else its first live one.
  const last = new WeakMap<Element, HTMLElement>();
  const rows = (): Element[] => [...(root.value?.querySelectorAll(ROW) ?? [])];
  const sync = (): void => {
    for (const row of rows()) {
      const controls = liveControls(row);
      const kept = last.get(row);
      markStop(row, controls.find((c) => c === kept) ?? controls[0]);
    }
  };
  onMounted(sync);
  onUpdated(sync);

  return {
    onFocusin: (event) => {
      const at = placeOf(event.target);
      if (at !== null) {
        last.set(at.row, at.control);
        markStop(at.row, at.control);
      }
    },
    onKeydown: (event) => {
      const at = placeOf(event.target);
      if (at === null || !isStep(event.key)) {
        return;
      }
      const step = STEPS[event.key];
      event.preventDefault();
      const all = rows();
      const row = all[all.indexOf(at.row) + step.row];
      const controls = row === undefined ? [] : liveControls(row);
      const index = liveControls(at.row).indexOf(at.control) + step.control;
      // A shorter next row takes its last control.
      controls[step.row === 0 ? index : Math.min(index, controls.length - 1)]?.focus();
    },
  };
};
