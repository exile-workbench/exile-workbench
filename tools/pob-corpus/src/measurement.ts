// One build's measurement: its schema, the file text (one output per line, for a readable diff) and the comparison (the corpus spec C4).
import { z } from 'zod';

// Infinity and not-a-number are the texts "inf", "-inf", "nan": JSON has neither.
const ValueSchema = z.union([z.number(), z.string(), z.boolean(), z.null()]);

const FactsSchema = z.object({
  level: z.number(),
  mainSkill: z.string(),
  weaponSet: z.number().nullable(),
  warnings: z.array(z.string()),
});

const MovedSchema = z.record(z.string(), z.tuple([ValueSchema, ValueSchema]));

const ChangeSchema = FactsSchema.extend({
  id: z.string(),
  changed: MovedSchema,
});

const RefusalSchema = z.object({ id: z.string(), state: z.record(z.string(), ValueSchema) });

// A modifier of a popup, on one line of the file: value, type, stat, source, source name, flags, tags (`lua/popups.lua`).
const PopupRowSchema = z.tuple([
  ValueSchema,
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  z.string(),
]);
// A section of a popup: PoB's own text, a table with columns of its own, or the modifiers under their label.
const PopupSectionSchema = z.union([
  z.object({ text: z.array(z.string()) }),
  z.object({ columns: z.array(z.string()), rows: z.array(z.array(ValueSchema)) }),
  z.object({ label: z.string().nullable(), rows: z.array(PopupRowSchema) }),
]);

// `ring`: what the ring of no lines moved against the build. Each line: what it moved against that ring.
const StillSchema = z.object({
  ring: MovedSchema,
  lines: z.array(z.object({ id: z.string(), rest: z.string().nullable(), changed: MovedSchema })),
});

export const MeasuredSchema = z.object({
  identity: FactsSchema.extend({
    pobVersion: z.string(),
    class: z.string(),
    ascendancy: z.string(),
    tree: z.string(),
    passives: z.number(),
    ascendancyPassives: z.number(),
  }),
  outputs: z.record(z.string(), ValueSchema),
  cases: z.array(z.union([ChangeSchema, RefusalSchema])),
  // Of a plain build: a what-if file has neither.
  popups: z.record(z.string(), z.array(PopupSectionSchema)).optional(),
  still: StillSchema.optional(),
  writesRefused: z.number(),
});

/** An expected file: the measurement and the PoB commit it was made on. */
export const ExpectedSchema = MeasuredSchema.extend({ pobCommit: z.string() });

export type Expected = z.infer<typeof ExpectedSchema>;
export type Measured = z.infer<typeof MeasuredSchema>;

const TOLERANCE = 1e-9;

const closeEnough = (a: unknown, b: unknown): boolean =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b))
    : a === b;

// Every leaf with its path. An empty list or object is a leaf too, so a vanished one is seen.
const leaves = (value: unknown, path: string): readonly (readonly [string, unknown])[] => {
  if (typeof value !== 'object' || value === null) {
    return [[path, value]];
  }
  const entries = Object.entries(value);
  return entries.length === 0
    ? [[path, 'empty']]
    : entries.flatMap(([key, v]) => leaves(v, path === '' ? key : `${path} / ${key}`));
};

/** The differences, one line each. A missing value and a 0 are different. */
export const differences = (expected: Measured, actual: Measured): readonly string[] => {
  const want = new Map(leaves(expected, ''));
  const got = new Map(leaves(actual, ''));
  const paths = [...new Set([...want.keys(), ...got.keys()])];
  const show = (side: ReadonlyMap<string, unknown>, path: string): string =>
    side.has(path) ? JSON.stringify(side.get(path)) : 'missing';
  return paths
    .filter((p) => want.has(p) !== got.has(p) || !closeEnough(want.get(p), got.get(p)))
    .map((p) => `${p}: expected ${show(want, p)}, measured ${show(got, p)}`);
};

const isPlainList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null);

const text = (value: unknown, indent: string): string => {
  if (typeof value !== 'object' || value === null || isPlainList(value)) {
    return JSON.stringify(value);
  }
  const inner = `${indent}  `;
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}'];
  const rows = Object.entries(value).map(([key, v]) => {
    const name = Array.isArray(value) ? '' : `${JSON.stringify(key)}: `;
    return `${inner}${name}${text(v, inner)}`;
  });
  return rows.length === 0 ? `${open}${close}` : `${open}\n${rows.join(',\n')}\n${indent}${close}`;
};

/** The file text: one value per line, a pair of values on one line. */
export const toFileText = (expected: Expected): string => `${text(expected, '')}\n`;
