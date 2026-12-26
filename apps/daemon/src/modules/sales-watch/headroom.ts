// The history headroom gate (S28 R6, D-S28-3): the two games' jobs share the account's history window, so while both are
// enabled a tick yields below the old gate's slots, or below all the window has when it has fewer (a cold seed), on the longest window (`old: SalesWatch.cs:153-158`, `:257-276`).
import type { BankStatus } from '@exile-workbench/contracts';

/** `old: SalesWatch.cs:257`: the fewest background slots a tick leaves the other game. */
const MIN_HISTORY_HEADROOM = 3;

export type HeadroomVerdict =
  | { readonly kind: 'send' }
  /** `headroom` null = no history window to read. */
  | { readonly kind: 'yield'; readonly headroom: number | null };

type Binding = { readonly headroom: number; readonly backgroundMax: number };

/** The longest history window with the least room for a background request, null with none to read. */
const bindingWindow = (status: BankStatus | null): Binding | null => {
  const windows = status?.families.history?.windows ?? [];
  const longest = Math.max(...windows.map((w) => w.periodSec));
  const [binding] = windows
    .filter((w) => w.periodSec === longest)
    .map((w) => ({ headroom: w.backgroundMax - w.used, backgroundMax: w.backgroundMax }))
    .toSorted((a, b) => a.headroom - b.headroom);
  return binding ?? null;
};

/** No gate while the other game's job is off: PoE2 alone sends as before S28. */
export const headroomGate = (o: {
  readonly otherEnabled: boolean;
  readonly status: () => BankStatus | null;
}): HeadroomVerdict => {
  if (!o.otherEnabled) {
    return { kind: 'send' };
  }
  const binding = bindingWindow(o.status());
  if (binding === null) {
    return { kind: 'yield', headroom: null };
  }
  const { headroom, backgroundMax } = binding;
  // The unread family's seed window has fewer slots than 3: a whole free window sends, so a first answer is ever read (D14).
  return headroom < Math.min(MIN_HISTORY_HEADROOM, backgroundMax)
    ? { kind: 'yield', headroom }
    : { kind: 'send' };
};
