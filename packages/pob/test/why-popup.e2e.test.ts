// @layer e2e. S44 AC4: the lines an answer names against the rows PoB's own window shows over the same number, on every build of the corpus.
import { loadScaledMs } from '@exile-workbench/config/testing';
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { ReadAsk } from '../src/engine/explain-request.ts';
import { endOf, explanationOf, figureOf, readAskOf, type Reading } from '../src/why/explain.ts';
import type { Explanation } from '../src/why/explanation.ts';
import { formulasOf } from '../src/why/formulas.ts';
import type { FormulaTable } from '../src/why/table.ts';
import { plainBuilds, sharedEngine, xmlOf, type Ask, type Vendor } from './corpus.testkit.ts';
import { popupsOf, type Popup } from './popups.testkit.ts';

const GAME_MS = loadScaledMs(120_000);
const GAMES = { pob1: 'poe1', pob2: 'poe2' } as const satisfies Readonly<Record<Vendor, Game>>;
const withShared = sharedEngine();

/** One line: what it does to which modifier, and how much from where. */
type Row = { readonly does: string; readonly says: string };

/** PoB's type of a modifier in the words of an answer. */
const kindOf = (type: string): string =>
  new Map([
    ...[
      ['BASE', 'flat'],
      ['INC', 'increased'],
      ['MORE', 'more'],
      ['OVERRIDE', 'fixed'],
      ['FLAG', 'fixed'],
    ].map(([from = '', to = '']) => [from, to] as const),
  ]).get(type) ?? type;

/** What an answer calls the thing PoB names in two columns. */
const sourceName = ({ source, name }: Popup['lines'][number]): string => {
  switch (source) {
    case 'Base':
      return "The character's own base";
    case 'Custom':
      return `Typed modifiers "${name}"`;
    case 'Item':
    case 'Tree':
    case 'Skill':
    case 'Quest':
      return name;
    default:
      return name === '' ? source : `${source}:${name}`;
  }
};

const shownRows = ({ lines }: Popup): readonly Row[] =>
  lines.map((line) => ({
    does: `${kindOf(line.type)} ${line.stat}`,
    says: `${String(line.value)} of ${sourceName(line)}`,
  }));

const answeredRows = ({ sources }: Explanation): readonly Row[] =>
  sources.flatMap(({ name, lines }) =>
    lines.map(({ kind, modifier, value }) => ({
      does: `${kind} ${modifier}`,
      says: `${String(value)} of ${name}`,
    })),
  );

/** The rows the others do not have, each as often as it is missing there. */
const missingIn = (others: readonly Row[], rows: readonly Row[]): readonly string[] => {
  const left = others.map(({ does, says }) => `${does}: ${says}`);
  return rows
    .map(({ does, says }) => `${does}: ${says}`)
    .filter((row) => {
      const at = left.indexOf(row);
      if (at === -1) {
        return true;
      }
      left.splice(at, 1);
      return false;
    });
};

const byId = <Asked extends { readonly id: string }>(asks: readonly Asked[]): readonly Asked[] => [
  ...new Map(asks.map((each) => [each.id, each])).values(),
];

/** Everything `why` reads for each number with a popup, in one request. */
const readingOf = async (ask: Ask, table: FormulaTable, build: string): Promise<Reading> => {
  const asks = [...popupsOf(build).keys()].map((output) => readAskOf(table, output));
  const read: ReadAsk = {
    groups: byId(asks.flatMap(({ groups }) => groups)),
    values: byId(asks.flatMap(({ values }) => values)),
    breakdowns: [...new Set(asks.flatMap(({ breakdowns }) => breakdowns))],
  };
  const answer = await ask({ op: 'explain', xml: xmlOf(build), changes: [], read });
  if (!answer.ok || 'refused' in answer.value) {
    throw new Error(JSON.stringify(answer));
  }
  return answer.value.base;
};

type Compared = { readonly rows: number; readonly wrong: readonly string[] };

const together = (all: readonly Compared[]): Compared => ({
  rows: all.reduce((sum, { rows }) => sum + rows, 0),
  wrong: all.flatMap(({ wrong }) => wrong),
});

type Read = { readonly game: Game; readonly table: FormulaTable; readonly reading: Reading };

const compareBuild = (build: string, { game, table, reading }: Read): Compared =>
  together(
    [...popupsOf(build)].map(([output, popup]): Compared => {
      const figure = figureOf(output, game, reading);
      if (figure === null) {
        return { rows: 0, wrong: [`${build}, ${output}: there is no answer`] };
      }
      const shown = shownRows(popup);
      const end = endOf(figure, reading, { options: [], table });
      // A formula also reads what this popup does not show, for example the conversion of mana.
      const told = answeredRows(explanationOf(end)).filter(({ does }) =>
        shown.some((row) => row.does === does),
      );
      return {
        rows: shown.length,
        wrong: [
          ...missingIn(told, shown).map((row) => `${build}, ${output}: not told: ${row}`),
          ...missingIn(shown, told).map((row) => `${build}, ${output}: not PoB's: ${row}`),
        ],
      };
    }),
  );

const compareGame = async (vendor: Vendor): Promise<Compared> =>
  await withShared(vendor, async (ask) => {
    const game = GAMES[vendor];
    const table = formulasOf(game);
    const found: Compared[] = [];
    for (const { id } of plainBuilds(vendor)) {
      const reading = await readingOf(ask, table, id);
      found.push(compareBuild(id, { game, table, reading }));
    }
    return together(found);
  });

describe('the lines of an answer', () => {
  it(
    "are the rows of PoB's own popup on both games",
    async () => {
      const poe2 = await compareGame('pob2');
      const poe1 = await compareGame('pob1');

      // The rows of all popups in tools/pob-corpus/expected.
      expect(poe2).toEqual({ rows: 114, wrong: [] });
      expect(poe1).toEqual({ rows: 764, wrong: [] });
    },
    GAME_MS,
  );
});
