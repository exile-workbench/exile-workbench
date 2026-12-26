// The item copies of a row of price presses (S6 R47, patch apt/0004 in HostClipboard.ts): presses are numbered and only the
// newest one is answered, with the last item text the row saw. The row polls until each press brought a copy, or 500 ms
// pass with no press and no new copy (a newer copy may overwrite an older one before a read). The user's own
// clipboard is saved at the first press of the row and written back once, after the last poll. A poll looks at Windows' count
// of clipboard changes and reads the text only after it moved (S6 R55, GGG's "once per manual key press"). Exports createItemCopy.
import type { Result } from '@exile-workbench/contracts';

/** Electron's clipboard, the part read here. */
type TextClipboard = {
  readonly readText: () => string;
  readonly writeText: (text: string) => void;
};

/** Windows' count of clipboard changes (adapters/clipboard-changes.ts). */
export type ClipboardChanges = {
  /**
   * Another number after each change, one to the same text included. 0 = none: this process has no access to the clipboard, or
   * nothing was copied since the logon.
   */
  readonly count: () => number;
  /** Whether a text lies there; opens no clipboard. */
  readonly hasText: () => boolean;
  /** Lets this process's timers fire to the millisecond, not every 15.6, until the answered function runs. */
  readonly fineTimers: () => () => number;
};

type ItemCopyDeps = {
  readonly clipboard: TextClipboard;
  readonly changes: Result<ClipboardChanges, string>;
  readonly isItem: (text: string) => boolean;
  readonly restore: () => boolean;
  readonly wait: (ms: number) => Promise<void>;
  /** The monotonic clock the poll's quiet is timed on (TS-REV-7): a wall clock that jumps would end a row early or late. */
  readonly monotonicMs: () => number;
  readonly warn: (line: string) => void;
};

/** Between two looks at the count: about 0.1 ms of CPU each. */
const LOOK_MS = 5;
/** Between two reads of the text where no count tells of a change. */
const POLL_MS = 48;
const POLL_LIMIT_MS = 500;
/** How long the item answered last, read again, waits for another one: its count may be another program's, before the copy. */
const STANDING_MS = 100;

type ItemCopy = {
  /**
   * The item text of this press; it rejects when a newer press came or `drop` was called after it, or when no item text came in time. `firstPress` is
   * APT's own first step (it reads the user's text and clears an item text off the clipboard), run at the first press of a
   * row only: it answers the user's text to write back. Skipped when nothing is to be written back and the count tells a
   * new copy from the item that stands, the same item again included.
   */
  readonly read: (firstPress: () => string) => Promise<string>;
  /** A press of another kind took the place of those that still wait: their copies are read and answered to none. */
  readonly drop: () => void;
  /** True from the first press of a row to the end of its last poll. */
  readonly busy: () => boolean;
  /**
   * Keeps an auto-copy that arrives while a press reads (it would hide the newer copy) and answers true; it is written when
   * the row ends with no copy, the card then still showing its item. False when no press reads.
   */
  readonly hold: (text: string) => boolean;
};

/** The count now, 0 where it cannot be read. */
const countOf = ({ changes }: ItemCopyDeps): number => (changes.ok ? changes.value.count() : 0);

const hasText = ({ changes }: ItemCopyDeps): boolean => changes.ok && changes.value.hasText();

/**
 * Each call waits for the next look at the clipboard and answers its text, null when there is nothing new to read. A moved
 * count is read once it stood still for two looks and a text is there: a read while the game holds the clipboard open, emptied
 * and not yet filled, can break its copy.
 */
const createLook = (deps: ItemCopyDeps): (() => Promise<string | null>) => {
  let looked = countOf(deps);
  let read = looked;
  // A text that is there and reads empty: another program holds the clipboard open. It is asked again, though the count stands.
  let againMs = Infinity;
  return async () => {
    await deps.wait(looked === 0 ? POLL_MS : LOOK_MS);
    const now = countOf(deps);
    const isStill = now === looked;
    looked = now;
    if (now !== 0 && (!isStill || (now === read && deps.monotonicMs() < againMs))) {
      return null;
    }
    if (now !== 0 && !hasText(deps)) {
      return null;
    }
    read = now;
    const text = deps.clipboard.readText();
    againMs = text === '' ? deps.monotonicMs() + POLL_MS : Infinity;
    return text;
  };
};

type Sighting = {
  /** The item to answer; null while there is none. */
  readonly item: () => string | null;
  /** How many copies the row brought. */
  readonly copies: () => number;
  /** Takes a look's text at `nowMs`; true when it is the news the row's quiet is timed from. */
  readonly take: (text: string | null, nowMs: number) => boolean;
};

/**
 * What a row saw. `standing` is the item that may lie on the clipboard since the last answer: read first, it is no copy yet,
 * and it is taken for the same item copied again when no other item came for STANDING_MS.
 */
const createSighting = (standing: string | null): Sighting => {
  let item: string | null = null;
  let copies = 0;
  let standingEndMs: number | null = null;
  const see = (text: string): void => {
    item = text;
    copies += 1;
  };
  return {
    item: () => item,
    copies: () => copies,
    take: (text, nowMs) => {
      if (item === null && standing !== null && standingEndMs !== null && nowMs >= standingEndMs) {
        see(standing);
      }
      if (text === null || text === item) {
        return false;
      }
      if (item === null && text === standing) {
        const isFirst = standingEndMs === null;
        standingEndMs ??= nowMs + STANDING_MS;
        return isFirst;
      }
      see(text);
      return true;
    },
  };
};

/** Without them a wait of 5 ms takes 15.6 in Electron's main. */
const withFineTimers = async <T>({ changes }: ItemCopyDeps, run: () => Promise<T>): Promise<T> => {
  const giveBack = changes.ok ? changes.value.fineTimers() : undefined;
  return run().finally(() => giveBack?.());
};

/** The end of a row: the user's text, then the auto-copy held while the row brought no copy; null = none to write. */
const putBack = (
  deps: ItemCopyDeps,
  { saved, late }: { readonly saved: string | null; readonly late: string | null },
): void => {
  if (saved !== null && deps.restore()) {
    deps.clipboard.writeText(saved);
  }
  if (late !== null) {
    deps.clipboard.writeText(late);
  }
};

/** One line at the start when the text is to be read every 48 ms. */
const warnUnread = (deps: ItemCopyDeps): void => {
  if (countOf(deps) === 0) {
    const why = deps.changes.ok ? 'Windows answers 0' : deps.changes.error;
    deps.warn(
      `warn [ClipboardPoller] the clipboard's change count cannot be read, a price key reads the text every 48 ms: ${why}`,
    );
  }
};

/** @public imported by the patched HostClipboard.ts (apt/0004), outside knip's view. */
export const createItemCopy = (deps: ItemCopyDeps): ItemCopy => {
  warnUnread(deps);
  let latest = 0;
  let row: Promise<string> | null = null;
  let held: string | null = null;
  let lastEventMs = 0;
  /** The item text answered last, null once an auto-copy took its place on the clipboard. */
  let answered: string | null = null;

  /**
   * Polls until each press of the row brought its copy, or until the limit passes with no press and no new copy: two
   * presses on one item, or a copy that overwrote an earlier one, show one change. Answers the last item text seen.
   */
  const lastItem = async (standing: string | null): Promise<string | null> => {
    const first = latest;
    const seen = createSighting(standing);
    const look = createLook(deps);
    while (deps.monotonicMs() - lastEventMs < POLL_LIMIT_MS && seen.copies() <= latest - first) {
      const text = await look();
      const nowMs = deps.monotonicMs();
      if (seen.take(text !== null && deps.isItem(text) ? text : null, nowMs)) {
        lastEventMs = nowMs;
      }
    }
    return seen.item();
  };

  const runRow = async (firstPress: () => string): Promise<string> => {
    // The first step comes before the first count: its own clear is no copy.
    const saved = deps.restore() || countOf(deps) === 0 ? firstPress() : null;
    const seen = await withFineTimers(deps, async () => lastItem(saved === null ? answered : null));
    putBack(deps, { saved, late: seen === null ? held : null });
    answered = seen;
    if (seen === null) {
      deps.warn('warn [ClipboardPoller] No item text found.');
      throw new Error('Reading clipboard timed out');
    }
    return seen;
  };

  return {
    read: async (firstPress) => {
      latest += 1;
      lastEventMs = deps.monotonicMs();
      const mine = latest;
      // Off the promise itself, a throw at any step included: a row left behind would fail every later press.
      row ??= runRow(firstPress).finally(() => {
        row = null;
        held = null;
      });
      const text = await row;
      if (mine !== latest) {
        throw new Error('a newer press took the clipboard');
      }
      return text;
    },
    drop: () => {
      latest += 1;
    },
    busy: () => row !== null,
    hold: (text) => {
      if (row === null) {
        answered = null;
        return false;
      }
      held = text;
      return true;
    },
  };
};
