// The grade of the vision rule over labelled frames: one verdict per glass frame and per list row, and their counts per set: gradeFrame, countsOf, TargetsSchema, LinesSchema. Pure.
import { decideScreen, type createNameIndex } from '@exile-workbench/vision';
import { z } from 'zod';

type Index = ReturnType<typeof createNameIndex>;

type Glass = {
  readonly set: 'glassA' | 'glassB';
  readonly id: number;
  readonly cursor: readonly [number, number];
  readonly kind: string | null;
  /** The name a person read in the frame; null where none can be read and a refusal is the right answer. */
  readonly name: string | null;
  readonly conf: string | null;
};
type List = {
  readonly set: 'poe2list';
  readonly id: string;
  readonly rows: readonly (readonly [number, string])[];
};
/** Sets of another kind (ordinary tooltips, which have their own reader) are no frames of this grade. */
type Target = Glass | List | { readonly set: 'tooltip' };
type Lines = readonly (readonly [number, number, number, number, string, ...unknown[]])[];
type Recorded = Readonly<Record<string, Lines>>;

const GlassSchema = z.looseObject({
  set: z.enum(['glassA', 'glassB']),
  id: z.int(),
  cursor: z.tuple([z.number(), z.number()]),
  kind: z.string().nullable(),
  name: z.string().nullable(),
  conf: z.string().nullable(),
});
const ListSchema = z.looseObject({
  set: z.literal('poe2list'),
  id: z.string(),
  rows: z.array(z.tuple([z.int(), z.string()])),
});
const OtherSchema = z.looseObject({ set: z.literal('tooltip') });

export const TargetsSchema: z.ZodType<readonly Target[]> = z.array(
  z.union([GlassSchema, ListSchema, OtherSchema]),
);
/** The lines a recogniser read, per `<set>:<id>`: x, y, w, h in client pixels, the text and an unused last member. */
export const LinesSchema: z.ZodType<Recorded> = z.record(
  z.string(),
  z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.string()]).rest(z.unknown())),
);

const VERDICTS = ['good', 'wrong', 'refused'] as const;

export type Graded = {
  readonly set: string;
  readonly frame: string;
  readonly verdict: (typeof VERDICTS)[number];
  /** The name that was answered, or why none was. */
  readonly said: string;
};

/** The recorded frames are 1440 lines high. */
const HEIGHT = 1440;

const screenOf = (lines: Lines, cursor: readonly [number, number]) => ({
  lines: lines.map(([x, y, w, h, text]) => ({ x, y, w, h, text })),
  // The recorded lines are those of whole pictures.
  panel: [],
  bands: [],
  cursor: { x: cursor[0], y: cursor[1] },
  height: HEIGHT,
});

const entryKey = (index: Index, name: string): string | null => {
  const match = index.best(name);
  return match?.score === 100 ? match.entry.key : null;
};

const gradeGlass = (target: Glass, lines: Lines, index: Index): Graded => {
  const decision = decideScreen('poe1', screenOf(lines, target.cursor), index);
  const at = { set: target.set, frame: String(target.id) } as const;
  if (decision.kind === 'item') {
    const isRight = target.name !== null && entryKey(index, target.name) === decision.entry.key;
    // A rare answered by a name carries a price it does not have.
    const verdict = isRight && target.kind !== 'Rare' ? 'good' : 'wrong';
    return { ...at, verdict, said: decision.entry.names[0]?.name ?? decision.entry.key };
  }
  if (decision.kind === 'list') {
    return { ...at, verdict: 'wrong', said: 'a list' };
  }
  const isRefusalRight =
    target.name === null || (target.kind === 'Rare' && decision.reason === 'rare-or-magic');
  return { ...at, verdict: isRefusalRight ? 'good' : 'refused', said: decision.reason };
};

const LEVEL = / \(.*\)$/;

const gradeList = (target: List, lines: Lines, index: Index): readonly Graded[] => {
  const decision = decideScreen('poe2', screenOf(lines, [0, 0]), index);
  const named = (decision.kind === 'list' ? decision.rows : []).flatMap(({ count, match }) =>
    match === null ? [] : [{ count, key: match.entry.key }],
  );
  const left = [...named];
  const wanted = target.rows.map(([count, name]): Graded => {
    const keys = [entryKey(index, name), entryKey(index, name.replace(LEVEL, ''))];
    const at = left.findIndex(({ key }) => keys.includes(key));
    const [row] = at === -1 ? [] : left.splice(at, 1);
    const ofRow = row?.count === count ? 'good' : 'wrong';
    return {
      set: target.set,
      frame: target.id,
      verdict: row === undefined ? 'refused' : ofRow,
      said: name,
    };
  });
  const invented = left.map(({ key }): Graded => ({
    set: target.set,
    frame: target.id,
    verdict: 'wrong',
    said: key,
  }));
  return [...wanted, ...invented];
};

/** The verdicts of one frame; none for a frame whose label a person was not sure of, or whose lines were not recorded. */
export const gradeFrame = (
  target: Target,
  recorded: Recorded,
  indexes: { readonly poe1: Index; readonly poe2: Index },
): readonly Graded[] => {
  if (target.set === 'tooltip') {
    return [];
  }
  const lines = recorded[`${target.set}:${String(target.id)}`];
  if (lines === undefined) {
    return [];
  }
  if (target.set === 'poe2list') {
    return gradeList(target, lines, indexes.poe2);
  }
  return target.conf === null || target.conf === 'high'
    ? [gradeGlass(target, lines, indexes.poe1)]
    : [];
};

/** One line per set: how many were good, wrong and refused, and which were wrong. */
export const countsOf = (graded: readonly Graded[]): readonly string[] =>
  [...Map.groupBy(graded, ({ set }) => set)].map(([set, rows]) => {
    const counts = VERDICTS.map(
      (verdict) => `${verdict} ${String(rows.filter((row) => row.verdict === verdict).length)}`,
    );
    const wrong = rows.filter(({ verdict }) => verdict === 'wrong').map(({ frame }) => frame);
    const named = wrong.length === 0 ? '' : `; wrong: ${wrong.join(' ')}`;
    return `${set}: ${counts.join(', ')} of ${String(rows.length)}${named}`;
  });
