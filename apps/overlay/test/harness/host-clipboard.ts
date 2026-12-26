// APT's real HostClipboard, patched and bundled, on a fake clipboard, a fake user32 and the test's clock (S6 R47, R55). A test
// puts its Fake at globalThis[FAKE_KEY]. Exports fakeOf, writeFakeClipboard (every
// bundle that carries HostClipboard needs it), hostOf, loadHostClass and the texts of the user and of an item.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleWith, OWN_MAIN_ALIASES } from './bundle-ee2-module.ts';

export const MINE = 'my own clipboard text';
export const itemOf = (name: string): string =>
  `Item Class: Rings\nRarity: Rare\n${name}\nRuby Ring`;

/** What user32 answers: a count of the changes, 0 (Windows gives none), or koffi does not load. */
export type Counter = 'counts' | 'zero' | 'missing';

/** The fake clipboard every bundled read and write goes to; each test sets it afresh. */
export type Fake = {
  text: string;
  readonly writes: string[];
  /** What each read got, the first press's own read included. */
  readonly reads: string[];
  readonly count: () => number;
  /** Another program holds the clipboard open: Electron's read answers ''. */
  isShut: boolean;
  /** Electron's read throws. */
  isBroken: boolean;
  /** Another program adds a format or writes the standing text again: the count moves, the text stays. */
  readonly touch: () => void;
  /** Fine timers asked for and not given back. */
  fine: number;
  readonly counter: Counter;
};
export const FAKE_KEY = '__ewFakeClipboard';

/** Its count moves with each write, one of the same text included, as Windows' does. */
export const fakeOf = (counter: Counter): Fake => {
  let text = MINE;
  let count = 1;
  return {
    get text() {
      return text;
    },
    set text(next: string) {
      text = next;
      count += 1;
    },
    writes: [],
    reads: [],
    count: () => (counter === 'zero' ? 0 : count),
    isShut: false,
    isBroken: false,
    touch: () => {
      count += 1;
    },
    fine: 0,
    counter,
  };
};

type Setting = { readonly restore: boolean };

/** The bundled HostClipboard's members the test drives, read through narrowing, never asserted. */
export type Host = {
  readonly read: () => Promise<string>;
  readonly polling: () => boolean;
  readonly hold: (text: string) => boolean;
  /** APT's own setting: the user's clipboard is written back after a read. */
  readonly set: (setting: Setting) => void;
};

export const hostOf = (raw: unknown, setting: Setting): Host => {
  const member = (name: string): ((...args: readonly unknown[]) => unknown) => {
    const fn: unknown = Reflect.get(Object(raw), name);
    if (typeof fn !== 'function') {
      throw new Error(`HostClipboard has no ${name}`);
    }
    return (...args) => {
      const answer: unknown = Reflect.apply(fn, raw, args);
      return answer;
    };
  };
  const readItemText = member('readItemText');
  const set = ({ restore }: Setting): void => {
    member('updateOptions')(restore);
  };
  set(setting);
  return {
    set,
    read: async () => {
      const text: unknown = await readItemText();
      return typeof text === 'string' ? text : '';
    },
    polling: () => Reflect.get(Object(raw), 'isPolling') === true,
    hold: (text) => member('holdWhileReading')(text) === true,
  };
};

/**
 * Writes the fake clipboard into a patched APT tree: `.ew-fakes/clipboard.cjs`, an electron with a clipboard alone, and the
 * koffi whose user32 counts that clipboard's changes, so no bundle of the tree asks this PC's. Answers the electron's path.
 */
export const writeFakeClipboard = (tree: string): string => {
  const fakes = join(tree, '.ew-fakes');
  mkdirSync(fakes);
  const electron = join(fakes, 'clipboard.cjs');
  writeFileSync(
    electron,
    `const fake = () => globalThis.${FAKE_KEY};
module.exports = { clipboard: {
  readText: () => { if (fake().isBroken) { throw new Error('clipboard broke'); } const text = fake().isShut ? '' : fake().text; fake().reads.push(text); return text; },
  writeText: (text) => { fake().text = text; fake().writes.push(text); },
} };`,
  );
  // Beside the bundle, where its own require looks, as the built main.js finds the real one.
  const koffi = join(tree, 'node_modules', 'koffi');
  mkdirSync(koffi, { recursive: true });
  writeFileSync(
    join(koffi, 'index.js'),
    `const fake = () => globalThis.${FAKE_KEY};
const calls = {
  GetClipboardSequenceNumber: () => fake().count(),
  IsClipboardFormatAvailable: (format) => (format === 13 && fake().text !== '' ? 1 : 0),
  timeBeginPeriod: () => { fake().fine += 1; return 0; },
  timeEndPeriod: () => { fake().fine -= 1; return 0; },
};
module.exports = { load: () => {
  if (fake().counter === 'missing') { throw new Error('koffi.node could not be found'); }
  return { func: (_convention, name) => calls[name] };
} };`,
  );
  return electron;
};

/** The bundled class of a patched APT tree, its electron and koffi the fakes. */
export const loadHostClass = async (tree: string): Promise<unknown> => {
  const loaded = await bundleWith(tree, join('main', 'src', 'shortcuts', 'HostClipboard.ts'), {
    aliases: { electron: writeFakeClipboard(tree), ...OWN_MAIN_ALIASES },
  });
  return loaded['HostClipboard'];
};
