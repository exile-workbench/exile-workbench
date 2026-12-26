// The stash searches of the waystones that kill his build and of those that do not (S6 R53), out of the daemon's dangers: the modifiers from the mark `deadly` up, worst first, as many as the search box takes, else the fixed list with the reason. Pure: no Vue. Exports buildSearchesOf, readySideOf, FIXED_SEARCHES.
import type { WaystoneDangers } from '@exile-workbench/contracts/pob';
import { buildOf, DEADLY_FROM } from '../quick/waystone-view.ts';
import {
  DEADLY_SEARCH,
  NO_DEADLY_SEARCH,
  SEARCH_BOX_LENGTH,
  WAYSTONE,
  type StashSearch,
} from './searches.ts';

type Dangers = Extract<WaystoneDangers, { status: 'ok' }>;

/** A search as its button shows it: under the name one short line per fact. */
export type ShownSearch = StashSearch & { readonly notes: readonly string[] };

/** `safe` = the waystones without what `deadly` lights. */
export type BuildSearches = { readonly deadly: ShownSearch; readonly safe: ShownSearch };

/** The search that takes the place of a ready entry. null = not a ready one: what he renamed or edited is his. */
export const readySideOf = ({ name, text }: StashSearch): keyof BuildSearches | null => {
  const isReady = (ready: StashSearch): boolean => ready.name === name && ready.text === text;
  if (isReady(DEADLY_SEARCH)) {
    return 'deadly';
  }
  return isReady(NO_DEADLY_SEARCH) ? 'safe' : null;
};

const fixed = (...notes: readonly string[]): BuildSearches => ({
  deadly: { ...DEADLY_SEARCH, notes },
  safe: { ...NO_DEADLY_SEARCH, notes },
});

/** Before anything is known of a build. */
export const FIXED_SEARCHES: BuildSearches = {
  deadly: { ...DEADLY_SEARCH, notes: [] },
  safe: { ...NO_DEADLY_SEARCH, notes: [] },
} as const;

const textOf = (terms: readonly string[]): string => `${WAYSTONE} "${terms.join('|')}"`;

/** As many of the terms as fit, none after the first that does not. */
const fitting = (terms: readonly string[]): readonly string[] => {
  const past = terms.findIndex(
    (_, at) => textOf(terms.slice(0, at + 1)).length > SEARCH_BOX_LENGTH,
  );
  return past === -1 ? terms : terms.slice(0, past);
};

const many = (count: number, one: string, more: string): string =>
  `${String(count)} ${count === 1 ? one : more}`;

/** What the search says nothing about: no danger is left out in silence. */
const unknownOf = ({ modifiers, unmeasured }: Dangers): readonly string[] => {
  const above = modifiers.filter(
    ({ hitsLostPct, atLeast }) => atLeast === true && hitsLostPct < DEADLY_FROM,
  ).length;
  return [
    ...(unmeasured === 0 ? [] : [many(unmeasured, 'danger is', 'dangers are') + ' not measured']),
    ...(above === 0
      ? []
      : [
          many(
            above,
            'curse is measured at its lowest level',
            'curses are measured at their lowest level',
          ),
        ]),
  ];
};

const safeOf = (
  terms: readonly string[],
  { who, unknown }: { readonly who: string; readonly unknown: readonly string[] },
): ShownSearch => {
  const text = textOf(['!Unidentified', ...terms]);
  const count = String(terms.length);
  // With one term left out it would light a waystone that kills his build.
  return text.length > SEARCH_BOX_LENGTH
    ? fixed(`Fixed list: the ${count} modifiers deadly for your build do not fit the search box`)
        .safe
    : {
        name: 'No deadly mods for your build',
        text,
        notes: [
          who,
          `Without the ${many(terms.length, 'modifier that costs', 'modifiers that cost')} ${String(DEADLY_FROM)}% of its hits or more`,
          ...unknown,
        ],
      };
};

const okSearches = (dangers: Dangers, nowMs: number): BuildSearches => {
  const deadly = dangers.modifiers
    .filter(({ hitsLostPct }) => hitsLostPct >= DEADLY_FROM)
    .toSorted((a, b) => b.hitsLostPct - a.hitsLostPct);
  const unknown = unknownOf(dangers);
  if (deadly.length === 0) {
    return fixed(
      `Fixed list: no measured modifier costs your build ${String(DEADLY_FROM)}%`,
      ...unknown,
    );
  }
  const { name, level, age, isOld } = buildOf(dangers.build, nowMs);
  const who = [name, level, ...(isOld ? [age] : [])].join(', ');
  const all = deadly.map(({ search }) => search);
  const terms = fitting(all);
  const left = all.length - terms.length;
  return {
    deadly: {
      name: 'Deadly for your build',
      text: textOf(terms),
      notes: [
        who,
        `${many(terms.length, 'modifier costs', 'modifiers cost')} ${String(DEADLY_FROM)}% of its hits or more`,
        ...(left === 0 ? [] : [`${String(left)} more did not fit the search box`]),
        ...unknown,
      ],
    },
    safe: safeOf(all, { who, unknown }),
  };
};

export const buildSearchesOf = (dangers: WaystoneDangers, nowMs: number): BuildSearches => {
  switch (dangers.status) {
    case 'ok':
      return okSearches(dangers, nowMs);
    case 'measuring':
      return fixed(
        `Fixed list until your build is measured, ${String(dangers.done)} of ${String(dangers.all)}`,
      );
    case 'no-build':
      return fixed('Fixed list. Load your PoE2 character for your own.');
    case 'failed':
      return fixed('Fixed list. Your build could not be measured.');
  }
};
