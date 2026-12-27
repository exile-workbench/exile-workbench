// The answer of one read: the decision with its prices, a reason in plain words, the text a gem is asked for at the trade site by, and the few facts the log may hold: answerOf, notSureOf, isUnsure, loggedOf.
import type { Game } from '@exile-workbench/contracts';
import {
  listAnswerOf,
  rowWith,
  type VisionAnswer,
  type VisionNamed,
  type VisionNotSureReason,
  type VisionRow,
} from '@exile-workbench/contracts/vision';
import { gemTextOf } from '@exile-workbench/game-data';
import type {
  decideScreen,
  ItemDecision,
  ListDecision,
  ListRow,
  NameEntry,
} from '@exile-workbench/vision';
import type { PriceByName } from './prices.ts';

type Decision = ReturnType<typeof decideScreen>;
type NotSureAnswer = Extract<VisionAnswer, { readonly kind: 'not-sure' }>;

const WHY = {
  'no-card': 'no item card under the cursor',
  'two-cards': 'two cards under the cursor',
  'name-hidden': 'the name is covered',
  'name-cut': 'a word of the name is covered',
  'base-differs': 'the line under the name is not its base',
  'rare-or-magic': 'a rare or magic item, its price is in its modifiers',
  'not-known': 'the name is not in the item data',
  'no-list': 'no reward list on the screen',
  'not-in-front': 'the game window is not in front',
  'bad-picture': 'the picture is too flat to read',
  'no-english-ocr': 'Windows has no English text recognition, add the English language pack',
  'reader-failed': 'the screen reader failed',
  'timed-out': 'the screen reader gave no answer in time',
  replaced: 'a newer read took its place',
  off: 'reading prices from the screen is off',
} as const satisfies Record<VisionNotSureReason, string>;

/** `detail` is added to the words: why the module is off. */
export const notSureOf = (
  game: Game,
  reason: VisionNotSureReason,
  more: { readonly read?: string | null; readonly detail?: string } = {},
): NotSureAnswer => ({
  kind: 'not-sure',
  game,
  reason,
  text: [
    'not sure: ',
    WHY[reason],
    ...(more.detail === undefined ? [] : [` (${more.detail})`]),
  ].join(''),
  read: more.read ?? null,
});

type PriceOf = (asked: Parameters<PriceByName>[1]) => ReturnType<PriceByName>;
type Found = {
  readonly entry: NameEntry;
  readonly score: number;
  readonly base: string | null;
  readonly level: number | null;
};

const namedOf = (found: Found, priceOf: PriceOf): VisionNamed => ({
  name: found.entry.names[0]?.name ?? found.entry.key,
  score: found.score,
  ...priceOf({ names: found.entry.names, base: found.base, level: found.level }),
});

/** A gem poe.ninja has no price of waits for the trade site's; any other name keeps its reason. */
const waitingOf = (item: VisionNamed, names: NameEntry['names'], level: number | null) => {
  const [only, another] = names;
  const kind = another === undefined ? only?.gem?.[0] : undefined;
  if (only === undefined || kind === undefined || item.price !== null) {
    return item;
  }
  // A support gem has no level.
  const floor = kind === 'skill' && level === null ? ({ floor: true } as const) : {};
  return { ...item, why: null, ask: gemTextOf({ name: only.name, kind, level }), ...floor };
};

const rowOf = ({ line, count, level, match, noItem }: ListRow, priceOf: PriceOf): VisionRow => {
  const { text, x, y, w, h } = line;
  const row = { text, box: { x, y, w, h }, count, level, item: null } as const;
  if (match === null) {
    return noItem ? { ...row, noItem } : row;
  }
  const named = namedOf({ ...match, base: null, level }, priceOf);
  return rowWith(row, waitingOf(named, match.entry.names, level));
};

const listOf = (
  game: Game,
  { rows, isWhole, missing }: ListDecision,
  priceOf: PriceOf,
): VisionAnswer =>
  listAnswerOf({ game, isWhole, missing, rows: rows.map((row) => rowOf(row, priceOf)) });

const itemOf = (game: Game, decision: ItemDecision, priceOf: PriceOf): VisionAnswer => ({
  kind: 'item',
  game,
  read: decision.read,
  ...namedOf({ ...decision, level: null }, priceOf),
});

/** A row nobody could name: `?`, which a reward that is no single item is not. */
const isUnread = ({ item, noItem }: VisionRow): boolean => item === null && noItem !== true;

/** What the switch of the unsure pictures keeps: a "not sure", a list with a row that was read and not named, and one with a row nobody read. */
export const isUnsure = (answer: VisionAnswer): boolean =>
  answer.kind === 'not-sure' ||
  (answer.kind === 'list' && (answer.missing !== undefined || answer.rows.some(isUnread)));

export const answerOf = (game: Game, decision: Decision, price: PriceByName): VisionAnswer => {
  const priceOf: PriceOf = (asked) => price(game, asked);
  switch (decision.kind) {
    case 'item':
      return itemOf(game, decision, priceOf);
    case 'list':
      return listOf(game, decision, priceOf);
    case 'not-sure':
      return notSureOf(game, decision.reason, { read: decision.read });
  }
};

/** The decision, the matched names and their scores; never a text that was read and not matched. */
export const loggedOf = (answer: VisionAnswer): Readonly<Record<string, unknown>> => {
  const { kind, game } = answer;
  switch (answer.kind) {
    case 'item':
      return { kind, game, name: answer.name, score: answer.score };
    case 'list':
      return {
        kind,
        game,
        rows: answer.rows.length,
        unpriced: answer.unpriced,
        unread: answer.rows.filter(isUnread).length,
        missing: answer.missing ?? 0,
        noItem: answer.rows.filter(({ noItem }) => noItem === true).length,
        names: answer.rows.flatMap(({ item }) =>
          item === null ? [] : [{ name: item.name, score: item.score }],
        ),
      };
    case 'not-sure':
      return { kind, game, reason: answer.reason };
  }
};
