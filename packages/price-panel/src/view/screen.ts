// The words and the places of the labels an Alt+G press draws: one label per row of the game's list beside its text, the summary over them, and the box by the cursor for one item or no answer. Pure: places are CSS pixels made from client pixels.
import { clamp } from '@exile-workbench/contracts';
import type {
  VisionAnswer,
  VisionBox,
  VisionNamed,
  VisionPrice,
  VisionRow,
} from '@exile-workbench/contracts/vision';
import { formatAmount } from '@exile-workbench/ui/recipes';
import type { ClientPoint, ScreenView } from '../screen-event.ts';
import { countText } from './units.ts';

type ListAnswer = Extract<VisionAnswer, { readonly kind: 'list' }>;

/** The unit of a price under one divine: the price window's. */
export type ScreenUnit = 'chaos' | 'exalted';

const SMALLEST = 0.01;

const worded = (amount: number, word: string): string => {
  const shown = amount > 0 && amount < SMALLEST ? `< ${String(SMALLEST)}` : formatAmount(amount);
  return `${shown} ${word}`;
};

/** `size` pieces of the priced name, in divine from one divine on. */
const amountText = (price: VisionPrice, size: number, unit: ScreenUnit): string => {
  const divine = price.divine * size;
  if (divine >= 1) {
    return worded(divine, 'divine');
  }
  return unit === 'exalted' && price.exalted !== undefined
    ? worded(price.exalted * size, 'exalted')
    : worded(price.chaos * size, 'chaos');
};

/** One label: what stands out, then what it is about. */
type NamedLabel = {
  readonly kind: 'priced' | 'waiting' | 'no-price' | 'no-item' | 'unread';
  readonly main: string;
  /** The count and the price of one, or that nobody could read the count; null for a single one. */
  readonly each: string | null;
  /** The name as matched, or the text of a row nobody could name. */
  readonly name: string;
  readonly notes: readonly string[];
};
/** `mark`: the words of the dearest row's mark, null on any other row. */
export type ScreenLabel = NamedLabel & { readonly mark: string | null };

const namedLabel = (item: VisionNamed, unit: ScreenUnit): NamedLabel => {
  const { name, price, warnings: notes } = item;
  if (item.ask !== undefined) {
    return { kind: 'waiting', main: 'asking…', each: null, name, notes };
  }
  if (price === null) {
    return { kind: 'no-price', main: item.why ?? 'no price known', each: null, name, notes };
  }
  const size = price.stack?.size ?? 1;
  return {
    kind: 'priced',
    main: `${item.floor === true ? 'from ' : ''}${amountText(price, size, unit)}`,
    each: size > 1 ? `${String(size)} × ${amountText(price, 1, unit)}` : null,
    name,
    notes,
  };
};

const unreadLabel = ({ text }: VisionRow): NamedLabel => ({
  kind: 'unread',
  main: '?',
  each: null,
  name: text,
  notes: ['no price known'],
});

/** A reward the game itself names no item of: nothing was misread. */
const noItemLabel = ({ text }: VisionRow): NamedLabel => ({
  kind: 'no-item',
  main: 'no single item',
  each: null,
  name: text,
  notes: [],
});

const rowLabel = (row: VisionRow, unit: ScreenUnit): NamedLabel => {
  if (row.item === null) {
    return row.noItem === true ? noItemLabel(row) : unreadLabel(row);
  }
  const label = namedLabel(row.item, unit);
  return row.count === null && label.kind === 'priced'
    ? { ...label, each: 'for one, count not read' }
    : label;
};

export const rowLabels = ({ rows, best }: ListAnswer, unit: ScreenUnit): readonly ScreenLabel[] =>
  rows.map((row, i) => ({
    ...rowLabel(row, unit),
    mark: best?.row === i ? best.mark : null,
  }));

/** How many rows of the panel nobody read (they have no label), how many still wait for the trade site, how many have no price and how many name no single item, null when every row was read and has a price. */
export const summaryOf = ({ rows, unpriced, missing = 0 }: ListAnswer): string | null => {
  const waiting = rows.filter(({ item }) => item?.ask !== undefined).length;
  const noItem = rows.filter((row) => row.noItem === true).length;
  const without = unpriced - waiting - noItem;
  const all = countText(rows.length, 'row');
  const parts = [
    ...(missing === 0 ? [] : [`${countText(missing, 'row')} not read`]),
    ...(waiting === 0 ? [] : [`asking the trade site for ${countText(waiting, 'row')}`]),
    ...(without === 0 ? [] : [`${String(without)} of ${all} without a price`]),
    ...(noItem === 0 ? [] : [`${countText(noItem, 'row')} with no single item`]),
  ];
  return parts.length === 0 ? null : parts.join(', ');
};

/** What an item that can be copied is priced with, as the screen key copies nothing. */
const copyLine = (keys: readonly string[]): readonly string[] =>
  keys.length === 0 ? [] : [`If the game copies this item, press ${keys.join(' or ')} on it.`];

/** The lines of the box by the cursor; null for a list, which has a label per row instead. */
export const boxLines = (
  view: ScreenView,
  unit: ScreenUnit,
  copyKeys: readonly string[],
): { readonly main: string; readonly rest: readonly string[] } | null => {
  if (view.kind === 'failed') {
    return { main: view.text, rest: copyLine(copyKeys) };
  }
  const { answer } = view;
  switch (answer.kind) {
    case 'list':
      return null;
    case 'item': {
      const { main, name, notes } = namedLabel(answer, unit);
      return {
        main,
        rest: [name, ...notes, ...(answer.price === null ? copyLine(copyKeys) : [])],
      };
    }
    case 'not-sure':
      return {
        main: answer.text,
        rest: [...(answer.read === null ? [] : [`“${answer.read}”`]), ...copyLine(copyKeys)],
      };
  }
};

// ---- places

/** The page in CSS pixels, `scale` physical pixels to each (the window's devicePixelRatio). */
export type Viewport = {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
};

/** The distance to one edge of the page: the label grows away from it. */
type Across = { readonly left: number } | { readonly right: number };
type Place = Across & { readonly top: number; readonly maxWidth: number };
type ListPlaces = {
  /** Of every label, the summary's too: CSS pixels, so a host's root font never grows a label into the next one. */
  readonly height: number;
  readonly fontSize: number;
  readonly rows: readonly Place[];
  readonly summary: Place;
};

const GAP = 8;
const MARGIN = 4;
const TALLEST = 24;
const LOWEST = 12;
/** A label with its name needs this much; with less on both sides, the side with more of it. */
const WIDE = 220;
/** A price and its mark need this much; with less on both sides the labels go under the rows. */
const NARROW = 96;
const FONT_SHARE = 0.58;

type Room = { readonly left: number; readonly right: number };

const sideOf = ({ left, right }: Room): 'right' | 'left' | 'under' => {
  if (right >= WIDE) {
    return 'right';
  }
  if (left >= WIDE) {
    return 'left';
  }
  if (Math.max(left, right) < NARROW) {
    return 'under';
  }
  return right >= left ? 'right' : 'left';
};

/** The least distance between two rows' middles, Infinity for one row. */
const pitchOf = (boxes: readonly VisionBox[]): number => {
  const middles = boxes.map(({ y, h }) => y + h / 2).toSorted((a, b) => a - b);
  return Math.min(...middles.slice(1).map((middle, i) => middle - (middles[i] ?? middle)));
};

const inCss = ({ x, y, w, h }: VisionBox, scale: number): VisionBox => ({
  x: x / scale,
  y: y / scale,
  w: w / scale,
  h: h / scale,
});

/**
 * A label per row in one column beside the rows' text, right of it where there is room, else left, else under each row:
 * never over a text of the list and never outside the page. The rows end at one edge, so the column starts there.
 */
export const placeLabels = (rows: readonly VisionBox[], view: Viewport): ListPlaces => {
  const boxes = rows.map((box) => inCss(box, view.scale));
  const left = Math.min(...boxes.map(({ x }) => x));
  const right = Math.max(...boxes.map(({ x, w }) => x + w));
  const room: Room = {
    left: left - GAP - MARGIN,
    right: view.width - right - GAP - MARGIN,
  };
  const side = sideOf(room);
  const taken = side === 'under' ? Math.max(...boxes.map(({ h }) => h)) : 0;
  const height = clamp(Math.round(pitchOf(boxes) - taken - MARGIN / 2), LOWEST, TALLEST);
  const across = {
    right: { left: right + GAP, maxWidth: room.right },
    left: { right: view.width - left + GAP, maxWidth: room.left },
    under: { right: Math.max(MARGIN, view.width - right), maxWidth: right - MARGIN },
  }[side];
  const inPage = (top: number): number => clamp(top, MARGIN, view.height - height - MARGIN);
  const tops = boxes.map(({ y, h }) =>
    inPage(side === 'under' ? y + h + 1 : y + h / 2 - height / 2),
  );
  const above = Math.min(...tops, ...boxes.map(({ y }) => y)) - height - MARGIN;
  const below = Math.max(...tops) + height + MARGIN;
  return {
    height,
    fontSize: Math.round(height * FONT_SHARE),
    rows: tops.map((top) => ({ ...across, top })),
    summary: { ...across, top: inPage(above < MARGIN ? below : above) },
  };
};

const CURSOR_GAP = 16;

/** The box by the cursor grows towards the middle of the page, so it stays on the page at any text. */
export const placeBox = (
  at: ClientPoint,
  view: Viewport,
): Across & ({ readonly top: number } | { readonly bottom: number }) => {
  const x = clamp(at.x / view.scale, 0, view.width);
  const y = clamp(at.y / view.scale, 0, view.height);
  return {
    ...(x > view.width / 2 ? { right: view.width - x + CURSOR_GAP } : { left: x + CURSOR_GAP }),
    ...(y > view.height / 2 ? { bottom: view.height - y + CURSOR_GAP } : { top: y + CURSOR_GAP }),
  };
};
