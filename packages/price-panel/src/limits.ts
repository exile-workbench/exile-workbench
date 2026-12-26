// The bank's live limits (S21 R29): our price searches go through the daemon's bank, so the block and EE2's
// Rate limiting popup show the bank's search and fetch windows and its next slot, read from main's GET /ew/status,
// which alone holds the token (S6 R27). Read once a second only while shown. Moved from `panel/bank-limits.ts`; the
// popup's own helpers stay in the PoE2 mount.
import {
  AgentPriceRefusalPartialSchema,
  parseJson,
  StatusSchema,
  type BankFamilyStatus,
  type Status,
} from '@exile-workbench/contracts';
import { getCurrentInstance, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import type { DoorFetch } from './adapter.ts';

type RuleLine = {
  readonly text: string;
  readonly full: boolean;
  readonly used: number;
  readonly max: number;
};

type FamilyLimits = {
  readonly family: 'search' | 'fetch';
  /** A search or fetch would wait now: queued behind the bank, or no slot until `nextSlot`. */
  readonly waiting: boolean;
  readonly nextSlot: string;
  /** Whole seconds to the next slot, 0 when it is free. */
  readonly nextSec: number;
  readonly queued: number;
  readonly rules: readonly RuleLine[];
};

export type BankLimitsView =
  | {
      readonly kind: 'families';
      readonly families: readonly FamilyLimits[];
      readonly limited: boolean;
    }
  | { readonly kind: 'unavailable'; readonly text: string };

const SHOWN = ['search', 'fetch'] as const;
const HTTP_OK = 200;
const READ_EVERY_MS = 1000;

const unavailable = (text: string): BankLimitsView => ({ kind: 'unavailable', text });

const familyLimits = (family: FamilyLimits['family'], f: BankFamilyStatus): FamilyLimits => {
  // A gate (a 429 or restriction) holds the family past its next window slot.
  const waitMs = Math.max(f.nextSlotMs, f.gatedMs);
  const nextSec = Math.max(0, Math.ceil(waitMs / 1000));
  return {
    family,
    waiting: waitMs > 0 || f.queued > 0,
    nextSlot: nextSec > 0 ? `next slot in ${String(nextSec)} s` : 'next slot free',
    nextSec,
    queued: f.queued,
    rules: f.windows.map((w) => ({
      text: `${String(w.used)} / ${String(w.max)} over ${String(w.periodSec)}s (${w.rule})`,
      full: w.used >= w.max,
      used: w.used,
      max: w.max,
    })),
  };
};

/** The search and fetch families of a status's bank, in that order. */
export const bankLimitsOf = (status: Status): BankLimitsView => {
  const { budget } = status;
  if (budget === null) {
    return unavailable('the daemon answered with no bank');
  }
  const families = SHOWN.flatMap((name) => {
    const f = budget.families[name];
    return f === undefined ? [] : [familyLimits(name, f)];
  });
  return families.length === 0
    ? unavailable('the bank holds no search or fetch family')
    : { kind: 'families', families, limited: families.some((f) => f.waiting) };
};

/** One `.ew-limit` line (R29): the family's fullest window and, while it waits, its next slot. */
export type LimitLine = { readonly text: string; readonly waiting: boolean };

const fullest = (rules: readonly RuleLine[]): RuleLine | undefined =>
  rules.reduce<RuleLine | undefined>(
    (best, rule) =>
      best === undefined || rule.used / Math.max(rule.max, 1) > best.used / Math.max(best.max, 1)
        ? rule
        : best,
    undefined,
  );

const FAMILY_WORDS = { search: 'trade searches', fetch: 'item reads' } as const;

/**
 * The block's limit lines: `<used> of <max> trade searches used` of its fullest window, `next in <s> s` when it waits. A
 * bank not read draws none: its raw cause helps no player.
 */
export const limitLinesOf = (view: BankLimitsView): readonly LimitLine[] => {
  if (view.kind === 'unavailable') {
    return [];
  }
  return view.families.flatMap((f) => {
    const rule = fullest(f.rules);
    if (rule === undefined) {
      return [];
    }
    const used = `${String(rule.used)} of ${String(rule.max)} ${FAMILY_WORDS[f.family]} used`;
    const wait = f.nextSec > 0 ? `, next in ${String(f.nextSec)} s` : '';
    return [{ text: `${used}${wait}`, waiting: f.waiting }];
  });
};

// main's refusal body (`{ok:false,error}`) names why; anything else is named by its status.
const refusalText = (httpStatus: number, text: string): string => {
  const refusal = parseJson(text, AgentPriceRefusalPartialSchema, 'AgentPriceRefusal');
  const error = refusal.ok && refusal.value.ok === false ? refusal.value.error : undefined;
  return error ?? `the overlay answered ${String(httpStatus)}`;
};

/** One read of the bank through main's GET /ew/status; every failure is the view's one line. */
export const readBankLimits = async (fetchImpl: DoorFetch): Promise<BankLimitsView> => {
  try {
    const res = await fetchImpl('/ew/status', { method: 'GET' });
    const text = await res.text();
    if (res.status !== HTTP_OK) {
      return unavailable(refusalText(res.status, text));
    }
    const status = parseJson(text, StatusSchema, 'Status');
    return status.ok ? bankLimitsOf(status.value) : unavailable('the daemon status did not parse');
  } catch (e) {
    return unavailable(`no answer from the overlay: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** The repeating timer the reads run on; the window's interval in the overlay, a fake in tests. */
export type Clock = {
  readonly every: (fn: () => void) => number;
  readonly stop: (id: number) => void;
};

/** The renderer's one-second interval; the block's countdown ticks on it too. */
export const windowClock = (): Clock => ({
  every: (fn) => window.setInterval(fn, READ_EVERY_MS),
  stop: (id) => {
    window.clearInterval(id);
  },
});

/**
 * The bank's view while `shown()` is true: one read at once, then one a second, one read in flight at a time; hidden
 * stops the reads and drops the view, unmounted stops them. Called in a component's setup (EE2's Vue 3.2).
 */
export const useBankLimits = (
  shown: () => boolean,
  deps: { readonly fetch: DoorFetch; readonly clock?: Clock },
): Readonly<Ref<BankLimitsView | null>> => {
  const clock = deps.clock ?? windowClock();
  const view = ref<BankLimitsView | null>(null);
  let timer: number | null = null;
  let inFlight = false;

  const read = (): void => {
    if (inFlight) {
      return;
    }
    inFlight = true;
    readBankLimits(deps.fetch)
      .then((next) => {
        if (timer !== null) {
          view.value = next;
        }
      })
      .finally(() => {
        inFlight = false;
      })
      .catch(() => undefined);
  };

  const stop = (): void => {
    if (timer !== null) {
      clock.stop(timer);
      timer = null;
    }
  };

  watch(
    shown,
    (on) => {
      if (on && timer === null) {
        timer = clock.every(read);
        read();
      } else if (!on) {
        stop();
        // A hidden view would go stale and keep the line marked.
        view.value = null;
      }
    },
    { immediate: true },
  );
  if (getCurrentInstance() !== null) {
    onBeforeUnmount(stop);
  }
  return view;
};
