// The card finder and the name rule of PoE1's glass (S39 R11, R12): the cards of the screen, the one under the cursor and the name two agreeing lines give it: decideCard. Every length is measured at 1440 lines of height and scaled with the window.
import { notSure, type ItemDecision, type NotSure } from './decision.ts';
import {
  foldName,
  isAccepted,
  MIN_SCORE,
  type NameEntry,
  type NameIndex,
  type NameMatch,
} from './name-index.ts';
import { centreX, centreY, type ScreenLine } from './screen-lines.ts';
import { partialRatio, ratio } from './similarity.ts';

const MEASURED_HEIGHT = 1440;

const HEADERS = ['curiodisplay', 'forbiddenreliquary'] as const;
const MIN_HEADER = 75;
const MIN_BASE = 75;
const STACK = 'stacksize';
const MIN_STACK = 80;
/** R12: what a unique's base may carry in front of its name. */
const BASE_PREFIXES = ['vestigial', 'superior', 'foulborn'] as const;

const AXIS = 45; // a card's lines share its axis
const FIRST_GAP = 20; // the header's own second line is not the name
const LINE_GAP = 150;
const NAME_TO_SECOND = 70;
const HEADER_TO_NAME = 110;
const SIDE = 70; // the frame beside the widest line
const PLATE_HALF = 575; // half of the display's usual width, a two-line plate
const CURRENCY_HALF = 230;
const ABOVE_HEADER = 20;
const ABOVE_NAME = 90; // the header nobody could read
const BELOW = 150;
const SAME_NAME = { x: 40, y: 12 } as const;
const OFF_AXIS_UNIQUE = 14;
const OFF_AXIS_CURRENCY = 25;

/** One card: its header (null when unreadable), its lines top down with the name first, and how far it reaches. */
type Card = {
  readonly header: ScreenLine | null;
  readonly lines: readonly ScreenLine[];
  readonly axis: number;
  /** Half of its width by its text, and at least the display's usual one. */
  readonly textHalf: number;
  readonly usualHalf: number;
  readonly top: number;
  readonly bottom: number;
};

export type Screen = {
  readonly lines: readonly ScreenLine[];
  readonly cursor: { readonly x: number; readonly y: number };
  /** The window's client height in pixels. */
  readonly height: number;
};

type Rule = { readonly index: NameIndex; readonly px: (measured: number) => number };

const isHeader = (line: ScreenLine): boolean => {
  const key = foldName(line.text);
  return HEADERS.some((header) => ratio(key, header) >= MIN_HEADER);
};

const isStack = (line: ScreenLine): boolean => {
  const key = foldName(line.text);
  return key.length >= STACK.length - 1 && partialRatio(STACK, key) >= MIN_STACK;
};

/** The unique's own base the line names, as the data spells it, null when it names none of them. */
const baseOf = (line: ScreenLine, entry: NameEntry): string | null => {
  const key = foldName(line.text);
  const prefix = BASE_PREFIXES.find((p) => key.startsWith(p)) ?? '';
  const bare = key.slice(prefix.length);
  let found: { readonly base: string; readonly score: number } | null = null;
  for (const [folded, base] of entry.bases) {
    const score = Math.max(ratio(key, folded), ratio(bare, folded));
    if (score >= MIN_BASE && score > (found?.score ?? 0)) {
      found = { base, score };
    }
  }
  return found?.base ?? null;
};

/** The lines under `head` on its axis, top down, until a wide gap or the next card's header. */
const linesUnder = (
  head: ScreenLine,
  lines: readonly ScreenLine[],
  px: Rule['px'],
): readonly ScreenLine[] => {
  const below = lines
    .filter(
      (line) =>
        line !== head &&
        Math.abs(centreX(line) - centreX(head)) <= px(AXIS) &&
        centreY(line) - centreY(head) > px(FIRST_GAP),
    )
    .toSorted((a, b) => a.y - b.y);
  const kept: ScreenLine[] = [];
  let y = centreY(head);
  for (const line of below) {
    if (centreY(line) - y > px(LINE_GAP) || isHeader(line)) {
      break;
    }
    kept.push(line);
    y = centreY(line);
  }
  return kept;
};

const cardOf = (
  head: ScreenLine,
  part: Pick<Card, 'header' | 'lines' | 'top'>,
  px: Rule['px'],
): Card => {
  const { lines } = part;
  const textHalf = Math.max(head.w, ...lines.map((line) => line.w)) / 2 + px(SIDE);
  const isPlate = lines.length > 1 && !lines.slice(1, 3).some(isStack);
  return {
    ...part,
    axis: centreX(head),
    textHalf,
    usualHalf: Math.max(textHalf, px(isPlate ? PLATE_HALF : CURRENCY_HALF)),
    bottom: centreY(lines.at(-1) ?? head) + px(BELOW),
  };
};

const headedCard = (header: ScreenLine, screen: Screen, { px }: Rule): Card =>
  cardOf(
    header,
    { header, lines: linesUnder(header, screen.lines, px), top: header.y - px(ABOVE_HEADER) },
    px,
  );

/** A name proves itself with the line right under it: a base of its own, or a stack size. */
const isProvenBy = (match: NameMatch, second: ScreenLine): boolean =>
  match.entry.bases.size > 0
    ? baseOf(second, match.entry) !== null
    : isAccepted(match) && isStack(second);

/** R11: a card with no readable header, found by its name and the line under it. */
const headlessCard = (name: ScreenLine, screen: Screen, { index, px }: Rule): Card | null => {
  const match = index.best(name.text);
  if (match === null || match.score < MIN_SCORE) {
    return null;
  }
  const rest = linesUnder(name, screen.lines, px);
  const [second] = rest;
  return second !== undefined &&
    centreY(second) - centreY(name) <= px(NAME_TO_SECOND) &&
    isProvenBy(match, second)
    ? cardOf(name, { header: null, lines: [name, ...rest], top: name.y - px(ABOVE_NAME) }, px)
    : null;
};

const cardsOf = (screen: Screen, rule: Rule): readonly Card[] => {
  const cards = screen.lines.filter(isHeader).map((line) => headedCard(line, screen, rule));
  // The engine may read one name twice, a pixel apart: both are the one card.
  const isTaken = (line: ScreenLine): boolean =>
    cards.some(
      ({ lines: [name] }) =>
        name !== undefined &&
        Math.abs(centreX(name) - centreX(line)) < rule.px(SAME_NAME.x) &&
        Math.abs(centreY(name) - centreY(line)) < rule.px(SAME_NAME.y),
    );
  for (const line of screen.lines) {
    const card = isTaken(line) ? null : headlessCard(line, screen, rule);
    if (card !== null) {
      cards.push(card);
    }
  }
  return cards;
};

/** R11: the cards holding the cursor, by the width of their text first, then by the display's usual width. */
const underCursor = (cards: readonly Card[], cursor: Screen['cursor']): readonly Card[] => {
  const holding = (half: 'textHalf' | 'usualHalf'): readonly Card[] =>
    cards.filter(
      (card) =>
        Math.abs(cursor.x - card.axis) <= card[half] &&
        card.top <= cursor.y &&
        cursor.y <= card.bottom,
    );
  const byText = holding('textHalf');
  return byText.length > 0 ? byText : holding('usualHalf');
};

type Named = { readonly card: Card; readonly name: ScreenLine; readonly match: NameMatch };

const item = ({ name, match }: Named, base: string | null): ItemDecision => ({
  kind: 'item',
  entry: match.entry,
  score: match.score,
  read: name.text,
  base,
});

const uniqueOf = (named: Named, px: Rule['px']): ItemDecision | NotSure => {
  const { card, name, match } = named;
  const [, second] = card.lines;
  const base = second === undefined ? null : baseOf(second, match.entry);
  if (second === undefined || base === null) {
    return notSure('base-differs', name.text);
  }
  // `Bloodplay` is a unique of the same base as `Replica Bloodplay`: only its place betrays the lost word.
  return Math.abs(centreX(name) - centreX(second)) > px(OFF_AXIS_UNIQUE)
    ? notSure('name-cut', name.text)
    : item(named, base);
};

const currencyOf = (named: Named, px: Rule['px']): ItemDecision | NotSure => {
  const { card, name } = named;
  const stack = card.lines.slice(1, 3).find(isStack);
  // With no header the stack line is the axis: the name's own centre would agree with itself.
  const axis = centreX(card.header ?? stack ?? name);
  if (Math.abs(centreX(name) - axis) > px(OFF_AXIS_CURRENCY)) {
    return notSure('name-cut', name.text);
  }
  return stack === undefined ? notSure('rare-or-magic', name.text) : item(named, null);
};

/** A name that lost its first word (`Replica`, `Tainted`) stands so far off the axis that the card's first line is the one under it. */
const cutNameOf = (card: Card, screen: Screen, { index, px }: Rule): ScreenLine | undefined => {
  const { header, lines } = card;
  const [second] = lines;
  if (header === null || second === undefined) {
    return undefined;
  }
  return screen.lines.find((line) => {
    const isBetween =
      centreY(line) - centreY(header) > px(FIRST_GAP) &&
      centreY(second) - centreY(line) > px(FIRST_GAP) &&
      Math.abs(centreX(line) - card.axis) <= card.textHalf;
    const match = isBetween ? index.best(line.text) : null;
    return match !== null && match.score >= MIN_SCORE && isProvenBy(match, second);
  });
};

/** R12: the name of one card, from its first line and the one that agrees with it. */
const nameOf = (card: Card, screen: Screen, rule: Rule): ItemDecision | NotSure => {
  const { index, px } = rule;
  const cut = cutNameOf(card, screen, rule);
  if (cut !== undefined) {
    return notSure('name-cut', cut.text);
  }
  const [name, second] = card.lines;
  if (
    name === undefined ||
    (card.header !== null && centreY(name) - centreY(card.header) > px(HEADER_TO_NAME))
  ) {
    return notSure('name-hidden');
  }
  const match = index.best(name.text);
  if (match !== null && isAccepted(match)) {
    const named = { card, name, match };
    return match.entry.bases.size > 0 ? uniqueOf(named, px) : currencyOf(named, px);
  }
  const isUnknown = match === null || match.score < MIN_SCORE;
  const base = second === undefined ? null : index.best(second.text);
  return notSure(
    isUnknown && base !== null && base.score >= MIN_SCORE ? 'rare-or-magic' : 'not-known',
    name.text,
  );
};

export const decideCard = (screen: Screen, index: NameIndex): ItemDecision | NotSure => {
  const rule: Rule = { index, px: (measured) => (measured * screen.height) / MEASURED_HEIGHT };
  const [card, ...more] = underCursor(cardsOf(screen, rule), screen.cursor);
  if (card === undefined) {
    return notSure('no-card');
  }
  return more.length > 0 ? notSure('two-cards') : nameOf(card, screen, rule);
};
