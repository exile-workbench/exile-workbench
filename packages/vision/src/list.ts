// The list finder: the rows `<count>x <name>`, `Skill: <name>` and `Support: <name>` of PoE2's reward panel, known by the panel's title over them or else by their common right edge; a row whose name is not certain stays in the list as `?`: decideList. The cursor is not used.
import { MAX_VISION_ROWS, type VisionBand } from '@exile-workbench/contracts/vision';
import type { GemKind } from '@exile-workbench/game-data';
import { notSure, type ListDecision, type ListRow, type NotSure } from './decision.ts';
import { isAccepted, type NameIndex, type NameMatch } from './name-index.ts';
import {
  isFull,
  isIn,
  isOn,
  isUncounted,
  missingUnder,
  namesNoItem,
  titledPlace,
  titleOf,
  unreadBands,
  type Place,
} from './panel.ts';
import { centreY, pxOf, rightOf, type ScreenLine } from './screen-lines.ts';

/** How far apart the rows' right edges may lie at 1440 lines (measured: 3 at most). */
const EDGE = 6;
const MIN_ROWS = 2;
/** A line this many row pitches past the first or the last row still belongs to the panel. */
const PITCHES_PAST = 1.5;

/** A gap over this many pitches holds a row nobody read. */
const PITCHES_APART = 1.5;
/** A pitch in heights of the rows' text, at most (measured: 2.4 to 3.5): two rows alone do not tell theirs. */
const PITCH_IN_HEIGHTS = 3.5;
/** The panel has room for 11 rows one pitch apart (measured once, 13.12.2026); from 10 on there may be more below. */
const FULL_PANEL = 10;

const ROW = /^\W*(?<count>[0-9lIi]{1,2})\s*[xX×]\s*(?<name>\S.{2,})$/u;
/** A count nobody can tell, `nx` or `?x`, before a name. */
const LOST_COUNT = /^\W*\S{0,2}[xX×]\s+(?=\S)/u;
/** `Skill` or `Support` as the reader writes it: `Sklll`, and `ESkill` with the rune before it as a letter (25.12.2026). */
const GEM_HEAD =
  /^\W*[A-Z]?(?:(?<skill>Sk[il1]{3})|Support)(?:\s*Level\s*(?<level>[0-9li]{1,2}))?\W*$/iu;
/** `Skill Level 20: ` with its first word lost beside the last rune (27.12.2026). A support gem has no level. */
const LEVEL_HEAD = /^\W*Level\s*(?<level>[0-9li]{1,2})\s*$/iu;
/** The halves of a cut row are this near, in heights of the text (measured: 0.6 at most). */
const CUT_HEIGHTS = 1.6;
const LEVEL = /\(\s*Level\s*(?<level>[0-9li]{1,2})\s*\)?$/iu;

/** A 1 read as two strokes (`Ilx Protective Alloy`, 27.12.2026), or an 11: nobody can tell. */
const TWO_STROKES = /^[lIi]{2}$/u;
/** Something of a name was read: a rune read as letters has two at most. */
const SOME_NAME = /\p{L}{3}/u;

/** The reader writes `l` and `I` for `1`. */
const digitsOf = (text: string): number => Number(text.replace(/[lIi]/g, '1'));

const levelOf = (name: string): number | null => {
  const level = LEVEL.exec(name)?.groups?.['level'];
  return level === undefined ? null : digitsOf(level);
};

/** The row's name with its level first (PoE2 1.0 names each level on its own), then without it. */
const matchOf = (name: string, level: number | null, index: NameIndex): NameMatch | null =>
  (level === null ? [name] : [name, name.replace(LEVEL, '')])
    .map((text) => index.best(text))
    .find((match) => match !== null && isAccepted(match)) ?? null;

type GemText = { readonly kind: GemKind; readonly level: number | null; readonly name: string };

/** What a line says of a gem, null when it starts as no gem's row; `name` is empty where the reader cut the row behind its head. */
const gemTextIn = (text: string): GemText | null => {
  const [head = '', ...rest] = text.split(':');
  const bare = rest.length === 0 ? undefined : LEVEL_HEAD.exec(head)?.groups;
  const groups = GEM_HEAD.exec(head)?.groups ?? bare;
  return groups === undefined
    ? null
    : {
        kind: groups['skill'] === undefined && bare === undefined ? 'support' : 'skill',
        level: groups['level'] === undefined ? null : digitsOf(groups['level']),
        name: rest.join(':').trim(),
      };
};

const joined = (head: ScreenLine, name: ScreenLine): ScreenLine => {
  const y = Math.min(head.y, name.y);
  return {
    x: head.x,
    y,
    w: rightOf(name) - head.x,
    h: Math.max(head.y + head.h, name.y + name.h) - y,
    text: `${head.text} ${name.text}`,
  };
};

/** The lines with each cut gem row whole again: its head and the nearest line right of it at its height. */
const withWholeGems = (lines: readonly ScreenLine[]): readonly ScreenLine[] => {
  const cut = new Map(
    lines
      .filter(({ text }) => gemTextIn(text)?.name === '')
      .flatMap((head) => {
        const [name] = lines
          .filter(
            (line) =>
              // A speck of the paper is a line of its own between the halves: `•`.
              /\p{L}/u.test(line.text) &&
              line.x > head.x &&
              line.x - rightOf(head) <= CUT_HEIGHTS * head.h &&
              Math.abs(centreY(line) - centreY(head)) <= head.h / 2,
          )
          .toSorted((a, b) => a.x - b.x);
        return name === undefined ? [] : [[head, name] as const];
      }),
  );
  const names = new Set(cut.values());
  return lines
    .filter((line) => !names.has(line))
    .map((line) => {
      const name = cut.get(line);
      return name === undefined ? line : joined(line, name);
    });
};

/** A row that says it is a gem is one of it, matched among the gems of its kind alone. */
const gemRowOf = (line: ScreenLine, index: NameIndex): ListRow | null => {
  const gem = gemTextIn(line.text);
  if (gem === null || gem.name === '') {
    return null;
  }
  const match = index.gems[gem.kind].best(gem.name);
  return {
    ...{ line, count: 1, level: gem.level },
    match: match !== null && isAccepted(match) ? match : null,
    noItem: false,
  };
};

const rowOf = (line: ScreenLine, index: NameIndex): ListRow | null => {
  const groups = ROW.exec(line.text.trim())?.groups;
  if (groups === undefined) {
    return gemRowOf(line, index);
  }
  const { count = '', name = '' } = groups;
  const level = levelOf(name);
  const read = digitsOf(count);
  // Nothing is offered zero times: the count was misread, and a price times a guessed count is a guessed price.
  return read === 0 || TWO_STROKES.test(count)
    ? { line, count: null, level, match: null, noItem: false }
    : { line, count: read, level, match: matchOf(name, level, index), noItem: false };
};

/** A row of the panel that names nothing: `?`, or a reward that is no single item. */
const namelessRow = (line: ScreenLine): ListRow => ({
  ...{ line, count: null, level: null, match: null },
  noItem: namesNoItem(line.text),
});

/** A row under the title: with no count to read it is still its name, of an unknown count. */
const titledRow = (line: ScreenLine, index: NameIndex): ListRow => {
  const row = rowOf(line, index);
  if (row !== null && row.count !== null) {
    return row;
  }
  const name = line.text.trim();
  const level = levelOf(name);
  // The count first: with it before a gem's name the level is lost. `Fox Idol` has none and is found as it stands.
  const match = matchOf(name.replace(LOST_COUNT, ''), level, index) ?? matchOf(name, level, index);
  const count = match !== null && isUncounted(match.entry.names) ? 1 : null;
  return { line, count, level, match, noItem: false };
};

/** `5x Random Currency` has a row's form, `Unique Ring` has none: neither is a row nobody could name. */
const withNoItem = (row: ListRow): ListRow =>
  row.match === null && namesNoItem(row.line.text) ? namelessRow(row.line) : row;

/** The largest group of rows whose right edges lie within `edge`, empty with no two of them. */
const alignedRows = (rows: readonly ListRow[], edge: number): readonly ListRow[] => {
  const groups = rows.map((rightmost) =>
    rows.filter(({ line }) => {
      const gap = rightOf(rightmost.line) - rightOf(line);
      return gap >= 0 && gap <= edge;
    }),
  );
  const largest = groups.reduce((best, group) => (group.length > best.length ? group : best), []);
  return largest.length >= MIN_ROWS ? largest : [];
};

/** Where the panel's rows stand: their right edge, and from the first to the last row with a little room past both. */
const panelOf = (rows: readonly ListRow[], edge: number): Place => {
  const rights = rows.map(({ line }) => rightOf(line));
  const ys = rows.map(({ line }) => centreY(line));
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const room = (PITCHES_PAST * (bottom - top)) / (rows.length - 1);
  return {
    left: Math.max(...rights) - edge,
    right: Math.min(...rights) + edge,
    top: top - room,
    bottom: bottom + room,
  };
};

const isWhole = (rows: readonly ListRow[]): boolean => {
  const ys = rows.map(({ line }) => centreY(line)).toSorted((a, b) => a - b);
  const gaps = ys.slice(1).map((y, i) => y - (ys[i] ?? y));
  const pitch = Math.min(...gaps, PITCH_IN_HEIGHTS * Math.max(...rows.map(({ line }) => line.h)));
  const span = (ys.at(-1) ?? 0) - (ys[0] ?? 0);
  return Math.max(...gaps) <= PITCHES_APART * pitch && Math.round(span / pitch) + 1 < FULL_PANEL;
};

const inOrder = (rows: readonly ListRow[]): readonly ListRow[] =>
  rows.toSorted((a, b) => a.line.y - b.line.y).slice(0, MAX_VISION_ROWS);

/**
 * The rows whose text was read and does not end at the rows' edge: one per parchment with no other row on it, `?`,
 * because a name cut or run together with something else (`Orbf`) may be another one's.
 */
const unplacedRows = (
  { lines, bands }: ListScreen,
  placed: readonly ListRow[],
  place: Place,
): readonly ListRow[] =>
  unreadBands(
    place,
    placed.map(({ line }) => line),
    bands,
  ).flatMap((band) => {
    const [line] = lines
      .filter((read) => isOn(band, read) && read.x < place.left && SOME_NAME.test(read.text))
      .toSorted((a, b) => rightOf(b) - rightOf(a));
    if (line === undefined) {
      return [];
    }
    // The labels stand behind the widest row: what runs past the edge would move them all.
    return [namelessRow({ ...line, w: Math.min(rightOf(line), place.right) - line.x })];
  });

type ListScreen = {
  readonly lines: readonly ScreenLine[];
  readonly bands: readonly VisionBand[];
  readonly height: number;
};

/** The rows under the panel's title, one is enough; null with no title or no row under it that says what it gives: another text may read like the title. */
const titledList = (screen: ListScreen, index: NameIndex): ListDecision | null => {
  const { lines, bands, height } = screen;
  const title = titleOf(lines);
  if (title === undefined) {
    return null;
  }
  const px = pxOf(height);
  const place = titledPlace(title, px);
  const placed = withWholeGems(lines)
    .filter((line) => isIn(place, line))
    .map((line) => withNoItem(titledRow(line, index)));
  const isBorneOut = placed.some(({ match, noItem }) => match !== null || noItem);
  if (!isBorneOut) {
    return null;
  }
  const rows = inOrder([...placed, ...unplacedRows(screen, placed, place)]);
  const boxes = rows.map(({ line }) => line);
  const missing = missingUnder(title, boxes, { bands, px });
  return {
    kind: 'list',
    rows,
    isWhole: missing === 0 && !isFull(title, boxes.at(-1), px),
    missing,
  };
};

export const decideList = (screen: ListScreen, index: NameIndex): ListDecision | NotSure => {
  const titled = titledList(screen, index);
  if (titled !== null) {
    return titled;
  }
  const edge = pxOf(screen.height)(EDGE);
  const read = withWholeGems(screen.lines).map((line) => rowOf(line, index) ?? line);
  const known = read.filter((row) => 'match' in row).filter((row) => row.match !== null);
  const aligned = alignedRows(known, edge);
  if (aligned.length === 0) {
    return notSure('no-list');
  }
  const panel = panelOf(aligned, edge);
  // A line of the panel that has no row's form is a row nobody could read: it stays, as `?`.
  const rows = inOrder(
    read
      .filter((row) => isIn(panel, 'match' in row ? row.line : row))
      .map((row) => ('match' in row ? withNoItem(row) : namelessRow(row))),
  );
  // With no title nothing says that the parchment is this list's: a gap only takes the `whole` away.
  return { kind: 'list', rows, isWhole: isWhole(rows), missing: 0 };
};
