// The bank's live limits: our price searches go through the daemon's bank, so the block and EE2's
// Rate limiting popup show the bank's search and fetch windows and its next slot, read from main's GET /ew/status,
// which alone holds the token, and from GET /ew/bank/identities when searches leave by more lines than home. Read once a second only while shown. Moved from `panel/bank-limits.ts`; the
// popup's own helpers stay in the PoE2 mount.
import {
  AgentPriceRefusalPartialSchema,
  BankIdentitiesAnswerSchema,
  parseJson,
  StatusSchema,
  type BankFamilyStatus,
  type BankIdentitiesAnswer,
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
  /** Home's windows, or with several lines one row per line. */
  readonly rules: readonly RuleLine[];
  /** With several lines, the one whose slot comes first: every member but `rules` is its own. */
  readonly soonest?: { readonly name: string; readonly rule: RuleLine | undefined };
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

const fullest = (rules: readonly RuleLine[]): RuleLine | undefined =>
  rules.reduce<RuleLine | undefined>(
    (best, rule) =>
      best === undefined || rule.used / Math.max(rule.max, 1) > best.used / Math.max(best.max, 1)
        ? rule
        : best,
    undefined,
  );

/** The lines a request may leave by, home first. */
type Lines = BankIdentitiesAnswer['identities'];

/** One family over several lines: a request leaves by the line whose slot comes first. */
const overLines = (family: FamilyLimits['family'], lines: Lines): readonly FamilyLimits[] => {
  const each = lines.flatMap(({ id, module, bank }) => {
    const f = bank.families[family];
    if (f === undefined) {
      return [];
    }
    const limits = familyLimits(family, f);
    return [{ name: module === null ? 'home' : id, limits, rule: fullest(limits.rules) }];
  });
  // Stable sorts: on one wait the line with no queue, then home.
  const [first] = each
    .toSorted((a, b) => Number(a.limits.waiting) - Number(b.limits.waiting))
    .toSorted((a, b) => a.limits.nextSec - b.limits.nextSec);
  if (first === undefined) {
    return [];
  }
  const rows = each.flatMap(({ name, limits, rule }) => {
    const wait = limits.nextSec > 0 ? `, ${limits.nextSlot}` : '';
    return rule === undefined
      ? []
      : [{ ...rule, text: `${name}: ${rule.text}${wait}`, full: limits.waiting }];
  });
  return [{ ...first.limits, rules: rows, soonest: { name: first.name, rule: first.rule } }];
};

/**
 * The search and fetch families of a status's bank, in that order; over every ready line when there is more than home
 * (`identities`, absent = home alone).
 */
export const bankLimitsOf = (status: Status, identities: Lines = []): BankLimitsView => {
  const { budget } = status;
  if (budget === null) {
    return unavailable('the daemon answered with no bank');
  }
  const lines = identities.filter((line) => line.ready !== false);
  const families = SHOWN.flatMap((name) => {
    if (lines.length > 1) {
      return overLines(name, lines);
    }
    const f = budget.families[name];
    return f === undefined ? [] : [familyLimits(name, f)];
  });
  return families.length === 0
    ? unavailable('the bank holds no search or fetch family')
    : { kind: 'families', families, limited: families.some((f) => f.waiting) };
};

/** One `.ew-limit` line: the family's fullest window and, while it waits, its next slot. */
export type LimitLine = { readonly text: string; readonly waiting: boolean };

const FAMILY_WORDS = { search: 'trade searches', fetch: 'item reads' } as const;

/**
 * The block's limit lines: `<used> of <max> trade searches used` of its fullest window, with several lines `on <line>`, the
 * one free first, `next in <s> s` when it waits. A bank not read draws none: its raw cause helps no player.
 */
export const limitLinesOf = (view: BankLimitsView): readonly LimitLine[] => {
  if (view.kind === 'unavailable') {
    return [];
  }
  return view.families.flatMap((f) => {
    const { soonest } = f;
    const rule = soonest === undefined ? fullest(f.rules) : soonest.rule;
    if (rule === undefined) {
      return [];
    }
    const on = soonest === undefined ? '' : ` on ${soonest.name}`;
    const used = `${String(rule.used)} of ${String(rule.max)} ${FAMILY_WORDS[f.family]} used${on}`;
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

/**
 * The bank's lines, read only when the status counts an identity beside home; none when main refuses that read. A failed
 * read rejects: the caller shows home's own numbers until the next one.
 */
const readLines = async (fetchImpl: DoorFetch, status: Status): Promise<Lines> => {
  if ((status.plugins?.identities ?? 0) === 0) {
    return [];
  }
  const res = await fetchImpl('/ew/bank/identities', { method: 'GET' });
  const answer = parseJson(await res.text(), BankIdentitiesAnswerSchema, 'BankIdentitiesAnswer');
  return res.status === HTTP_OK && answer.ok ? answer.value.identities : [];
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
    if (!status.ok) {
      return unavailable('the daemon status did not parse');
    }
    try {
      return bankLimitsOf(status.value, await readLines(fetchImpl, status.value));
    } catch {
      return bankLimitsOf(status.value);
    }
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
