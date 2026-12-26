// The status row's chips (S21 R23): one lookup keyed by chip id, each row reading structured members only (S1 R17), so a
// later spec adds a row (M3a X88) without touching the others. Pure: no Vue.
import type { PriceAnswer, PriceProgress } from '@exile-workbench/contracts';
import type { PanelView } from '../panel-state.ts';
import { VIEW_LABELS, VIEW_TONES, type Tone } from './model.ts';
import { ageText, countText, daysOf, sourceText } from './units.ts';

export type Chip = {
  readonly id: string;
  /** The chip's hook classes: its own, and `ew-fact` beside it on a fact chip. */
  readonly cls: string;
  readonly text: string;
  readonly title: string | null;
  readonly tone: Tone;
};

type ChipInput = {
  readonly view: PanelView;
  readonly answer: PriceAnswer | null;
  readonly progress: PriceProgress | null;
};

type Row = {
  readonly cls: string;
  readonly tone: Tone | ((input: ChipInput) => Tone);
  /** The chip's text and title, or null when it does not show. */
  readonly of: (
    input: ChipInput,
  ) => { readonly text: string; readonly title: string | null } | null;
};

export const THIN_TITLE =
  'poe.ninja saw less than one of these traded at this price, so it may not sell there';
export const UNID_TITLE =
  'compared with unidentified copies only: the identified item trades at a different price';
// The warnings name each left-out line; this says what that does to the price.
export const PARTIAL_TITLE =
  'some lines of this item are not known yet (named below), so the price leaves them out: it can be far too low when one of them is what makes the item valuable; it is never copied for you';
/** S24 R29; the old title's "nothing was copied" is left out: S6 R31 copies every priced answer. */
export const TRASH_TITLE = 'the market clears this at a chaos or two: not worth the time to list';
/** S20 R26: what the answer is, over the price; every other chip says how it was reached and stands under it. */
const STATUS_CHIPS = ['view', 'partial', 'trash', 'provisional', 'cached'] as const;

const factsOf = (input: ChipInput) => input.answer?.facts;

/** S20 R21: a price without some of the item's lines, final or provisional: the block marks its headline `at least`. */
export const isFloor = ({ answer, progress }: Pick<ChipInput, 'answer' | 'progress'>): boolean =>
  (answer?.partial ?? progress?.partial) === true;

const ROWS: Readonly<Record<string, Row>> = {
  view: {
    cls: 'ew-view',
    tone: ({ view }) => VIEW_TONES[view],
    // S20 R21: a partial price shows one amber chip, never the green one beside it.
    of: ({ view, answer, progress }) =>
      view === 'idle' || (isFloor({ answer, progress }) && (answer?.shown.price ?? null) !== null)
        ? null
        : { text: VIEW_LABELS[view], title: null },
  },
  partial: {
    cls: 'ew-partial',
    tone: 'warn',
    of: (input) => (isFloor(input) ? { text: 'may be far too low', title: PARTIAL_TITLE } : null),
  },
  trash: {
    cls: 'ew-trash',
    tone: 'danger',
    of: ({ answer }) =>
      answer?.trash === true ? { text: 'not worth listing', title: TRASH_TITLE } : null,
  },
  provisional: {
    cls: 'ew-provisional',
    tone: 'warn',
    of: ({ view, progress }) =>
      view === 'running' && (progress?.provisional ?? null) !== null
        ? {
            text: 'first guess',
            title: 'from the first searches; the price can still change until the check ends',
          }
        : null,
  },
  cached: {
    cls: 'ew-cached',
    tone: 'muted',
    of: ({ answer }) => {
      if (answer?.cached !== true) {
        return null;
      }
      const age = ageText(answer.ageMinutes);
      const source = sourceText(answer.cachedFrom);
      return {
        text: `checked ${age} ago`,
        title: `priced ${age} ago by ${source}; refresh to price it again`,
      };
    },
  },
  stale: {
    cls: 'ew-fact ew-fact-stale',
    tone: 'warn',
    of: (input) =>
      factsOf(input)?.stale === true
        ? {
            text: 'old listings',
            title: 'the newest similar listings are old, so the price may be out of date',
          }
        : null,
  },
  thin: {
    cls: 'ew-thin',
    tone: 'warn',
    of: ({ answer }) =>
      answer?.thin === true ? { text: 'rarely traded', title: THIN_TITLE } : null,
  },
  unid: {
    cls: 'ew-unid',
    tone: 'warn',
    of: ({ answer }) =>
      answer?.unidentified === true
        ? { text: 'price while unidentified', title: UNID_TITLE }
        : null,
  },
  ignored: {
    cls: 'ew-fact ew-fact-ignored',
    tone: 'muted',
    of: (input) => {
      const dropped = factsOf(input)?.droppedMods ?? [];
      return dropped.length === 0
        ? null
        : {
            text: `ignored ${countText(dropped.length, 'mod')}`,
            title: `ignored: ${dropped.join(', ')}`,
          };
    },
  },
  rolls: {
    cls: 'ew-fact ew-fact-rolls',
    tone: 'muted',
    // S24 R28: a soften chip names the same relaxation with its factor, so this one stands aside.
    of: (input) =>
      factsOf(input)?.loweredMins === true && (factsOf(input)?.soften ?? null) === null
        ? {
            text: 'lower rolls included',
            title: 'items with lower rolls were compared too, because too few match yours',
          }
        : null,
  },
  soften: {
    cls: 'ew-fact ew-fact-soften',
    tone: 'muted',
    of: (input) => {
      const soften = factsOf(input)?.soften ?? null;
      if (soften === null) {
        return null;
      }
      return {
        text:
          soften.factor === 0
            ? 'any rolls included'
            : `rolls up to ${String(Math.round((1 - soften.factor) * 100))}% lower included`,
        title: 'items with lower rolls were compared too, because too few match yours',
      };
    },
  },
  identity: {
    cls: 'ew-fact ew-fact-identity',
    tone: 'muted',
    of: (input) => {
      const relaxed = factsOf(input)?.relaxedIdentity ?? [];
      return relaxed.length === 0
        ? null
        : {
            text: 'looser match',
            title: `left out of the search, because too few items match yours: ${relaxed.join(', ')}`,
          };
    },
  },
  held: {
    cls: 'ew-fact ew-fact-held',
    tone: 'warn',
    of: (input) => {
      const swap = factsOf(input)?.populationSwap ?? null;
      if (swap === null) {
        return null;
      }
      const ratio = String(swap.ratio);
      return {
        text: 'priced with its rare modifier',
        title: `only items with "${swap.droppedText}" were compared: without it there are ${ratio} times as many for sale`,
      };
    },
  },
  refused: {
    cls: 'ew-fact ew-fact-refused',
    tone: 'muted',
    of: (input) => {
      const swap = factsOf(input)?.populationSwap ?? null;
      const total = swap?.total ?? 0;
      if (swap === null || total <= 0) {
        return null;
      }
      return {
        text: `${String(total)} for sale without it`,
        title: `${String(total)} similar items are for sale without "${swap.droppedText}"; they were not compared`,
      };
    },
  },
  age: {
    cls: 'ew-fact ew-fact-age',
    tone: 'muted',
    of: (input) => {
      const facts = factsOf(input);
      const comparables = input.answer?.comparables ?? 0;
      if (facts?.medianAgeDays === null || facts?.medianAgeDays === undefined || comparables <= 0) {
        return null;
      }
      const days = daysOf(facts.medianAgeDays);
      const ago = countText(days, 'day');
      return {
        text: days === 0 ? 'listed today' : `listed ${ago} ago`,
        title: `half of the compared items were listed ${ago} ago or earlier; ${String(facts.freshCount)} of ${String(comparables)} in the last 2 days`,
      };
    },
  },
  fixing: {
    cls: 'ew-fact ew-fact-fixing',
    tone: 'warn',
    // S4 R28: the commonest ask is far from the middle one, nothing more; what was left out is the strip's to count.
    of: (input) =>
      factsOf(input)?.priceFixing === true
        ? {
            text: 'asks far apart',
            title:
              input.answer?.basis === 'band'
                ? 'sellers ask very different prices; this price is from the cheap end'
                : 'sellers ask very different prices',
          }
        : null,
  },
} as const;

/** The chips of the status row in the table's order, each from its row of the one lookup. */
export const chipsOf = (
  view: PanelView,
  answer: PriceAnswer | null,
  progress: PriceProgress | null,
): readonly Chip[] => {
  const input: ChipInput = { view, answer, progress };
  return Object.entries(ROWS).flatMap(([id, row]) => {
    const shown = row.of(input);
    if (shown === null) {
      return [];
    }
    const tone = typeof row.tone === 'function' ? row.tone(input) : row.tone;
    return [{ id, cls: row.cls, tone, ...shown }];
  });
};

/** S16 R34, W5: a restarting daemon's view chip says restarting, agreeing with its line. */
export const withDaemonChip = (
  chips: readonly Chip[],
  daemon: { readonly restarting: boolean },
): readonly Chip[] =>
  daemon.restarting
    ? chips.map((chip) => (chip.id === 'view' ? { ...chip, text: 'restarting' } : chip))
    : chips;

export const isStatusChip = (chip: Chip): boolean => STATUS_CHIPS.some((id) => id === chip.id);
