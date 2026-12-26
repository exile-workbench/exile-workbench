// formOf, bodyOf, invalidOf (S16 R17): a section's JSON Schema as form fields, the PUT body built from them, a field's bound check. Pure: no DOM, no fetch.
import type { JsonObject } from '@exile-workbench/contracts';

type Base = {
  readonly path: readonly string[];
  /** The path joined by `.`: the key of a field in `edits`. */
  readonly key: string;
  /** What the panel shows: the stored value, else the default. */
  readonly value: unknown;
  /** The section's own value at the path, undefined when absent. */
  readonly stored: unknown;
  /** An absent group's default for this member, else the schema's own. */
  readonly default: unknown;
};

export type Field =
  | (Base & { readonly kind: 'switch' })
  | (Base & { readonly kind: 'toggle' | 'select'; readonly options: readonly string[] })
  | (Base & {
      readonly kind: 'text';
      readonly minLength: number | null;
      readonly maxLength: number | null;
    })
  | (Base & {
      readonly kind: 'number';
      readonly integer: boolean;
      readonly minimum: number | null;
      readonly maximum: number | null;
    })
  | (Base & { readonly kind: 'nullable'; readonly inner: Field })
  | (Base & { readonly kind: 'list' })
  | (Base & { readonly kind: 'group'; readonly fields: readonly Field[] })
  | (Base & { readonly kind: 'readonly' });

type Schema = Readonly<Record<string, unknown>>;

/** R17: an enum of this many values or fewer is a toggle group, a longer one a select. */
const MAX_TOGGLE = 4;

const isRecord = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOr = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const stringsOf = (value: unknown): readonly string[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const strings = value.filter((item): item is string => typeof item === 'string');
  return strings.length === value.length ? strings : null;
};

const isStringList = (value: unknown): boolean => stringsOf(value) !== null;

// R17: `anyOf` with `{ type: 'null' }` beside one schema, or a `type` list holding `null` beside one type.
const nonNullOf = (p: Schema): Schema | null => {
  const anyOf = p['anyOf'];
  if (Array.isArray(anyOf)) {
    const parts = anyOf.filter(isRecord);
    const others = parts.filter((part) => part['type'] !== 'null');
    return parts.length === 2 && others.length === 1 ? (others[0] ?? null) : null;
  }
  const types = stringsOf(p['type']);
  const others = (types ?? []).filter((type) => type !== 'null');
  return types !== null && types.includes('null') && others.length === 1
    ? { ...p, type: others[0] }
    : null;
};

type At = {
  readonly path: readonly string[];
  readonly stored: unknown;
  readonly has: boolean;
  /** What the absent group around it has for it as a default. */
  readonly fallback: unknown;
};

type Matcher = (p: Schema, base: Base, at: At) => Field | null;

const childrenOf = (
  properties: Schema,
  parent: readonly string[],
  { value, fallback }: { readonly value: unknown; readonly fallback?: unknown },
): Field[] =>
  Object.entries(properties).map(([name, schema]) => {
    const has = isRecord(value) && Object.hasOwn(value, name);
    return fieldOf(schema, {
      path: [...parent, name],
      stored: has && isRecord(value) ? value[name] : undefined,
      has,
      fallback: isRecord(fallback) ? fallback[name] : undefined,
    });
  });

// In order: the first that matches gives the field, none = read-only JSON.
const MATCHERS = [
  (p, base, at) => {
    const inner = nonNullOf(p);
    return inner === null ? null : { ...base, kind: 'nullable', inner: fieldOf(inner, at) };
  },
  (p, base) => (p['type'] === 'boolean' ? { ...base, kind: 'switch' } : null),
  (p, base) => {
    const options = p['type'] === 'string' ? stringsOf(p['enum']) : null;
    if (options === null) {
      return null;
    }
    return { ...base, kind: options.length <= MAX_TOGGLE ? 'toggle' : 'select', options };
  },
  (p, base) =>
    p['type'] === 'string'
      ? {
          ...base,
          kind: 'text',
          minLength: numberOr(p['minLength']),
          maxLength: numberOr(p['maxLength']),
        }
      : null,
  (p, base) =>
    p['type'] === 'integer' || p['type'] === 'number'
      ? {
          ...base,
          kind: 'number',
          integer: p['type'] === 'integer',
          minimum: numberOr(p['minimum']),
          maximum: numberOr(p['maximum']),
        }
      : null,
  (p, base) =>
    p['type'] === 'array' && isRecord(p['items']) && p['items']['type'] === 'string'
      ? { ...base, kind: 'list' }
      : null,
  (p, base, at) => {
    const properties = p['type'] === 'object' ? p['properties'] : undefined;
    return isRecord(properties) && Object.keys(properties).length > 0
      ? {
          ...base,
          kind: 'group',
          fields: childrenOf(properties, at.path, {
            value: at.stored,
            // A stored group is what it holds: its default stands for the whole of an absent one.
            fallback: at.has ? undefined : base.default,
          }),
        }
      : null;
  },
] as const satisfies readonly Matcher[];

function fieldOf(schema: unknown, at: At): Field {
  const p = isRecord(schema) ? schema : {};
  const byDefault = at.fallback === undefined ? p['default'] : at.fallback;
  const base: Base = {
    path: at.path,
    key: at.path.join('.'),
    value: at.has ? at.stored : byDefault,
    stored: at.stored,
    default: byDefault,
  };
  for (const match of MATCHERS) {
    const field = match(p, base, at);
    if (field !== null) {
      return field;
    }
  }
  return { ...base, kind: 'readonly' };
}

/** R17: one field per schema property, in the schema's order; a section with no schema is one read-only field. */
export const formOf = (schema: JsonObject | null, value: unknown): Field[] => {
  const properties = schema?.['properties'];
  if (schema === null || !isRecord(properties)) {
    return [{ kind: 'readonly', path: [], key: '', value, stored: value, default: undefined }];
  }
  return childrenOf(properties, [], { value });
};

/** A rendered row of a section's panel: a group is a heading row, its fields follow one level deeper. */
type Row = { readonly field: Field; readonly depth: number };

/** The rows the panel renders, in order. */
export const rowsOf = (list: readonly Field[], depth = 0): Row[] =>
  list.flatMap((field) =>
    field.kind === 'group'
      ? [{ field, depth }, ...rowsOf(field.fields, depth + 1)]
      : [{ field, depth }],
  );

const entryOf = (field: Field, edits: ReadonlyMap<string, unknown>): unknown => {
  if (field.kind === 'group') {
    const nested = bodyOf(field.fields, edits);
    if (Object.keys(nested).length === 0) {
      return undefined;
    }
    return field.stored === undefined && isRecord(field.default)
      ? { ...field.default, ...nested }
      : nested;
  }
  return edits.has(field.key) ? edits.get(field.key) : field.stored;
};

/**
 * R17: the PUT body, schema properties only: each edit, else the stored value. A default only shown is left out, so
 * the daemon never freezes it into the file (R4), but for an absent group with a default of its own: one edit in it sends
 * the group whole, as the schema may ask for each member. A key the schema lacks is never sent.
 */
export const bodyOf = (
  fields: readonly Field[],
  edits: ReadonlyMap<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const value = entryOf(field, edits);
      return value === undefined ? [] : [[field.path.at(-1) ?? '', value]];
    }),
  );

const textIssue = (field: Extract<Field, { kind: 'text' }>, value: unknown): string | null => {
  if (typeof value !== 'string') {
    return 'text';
  }
  if (field.minLength !== null && value.length < field.minLength) {
    return `at least ${String(field.minLength)} characters`;
  }
  return field.maxLength !== null && value.length > field.maxLength
    ? `at most ${String(field.maxLength)} characters`
    : null;
};

const numberIssue = (field: Extract<Field, { kind: 'number' }>, value: unknown): string | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'a number';
  }
  if (field.integer && !Number.isInteger(value)) {
    return 'a whole number';
  }
  if (field.minimum !== null && value < field.minimum) {
    return `at least ${String(field.minimum)}`;
  }
  return field.maximum !== null && value > field.maximum
    ? `at most ${String(field.maximum)}`
    : null;
};

/** R18: why `value` fails the field's bounds, or null when it passes. */
export const invalidOf = (field: Field, value: unknown): string | null => {
  switch (field.kind) {
    case 'switch':
      return typeof value === 'boolean' ? null : 'on or off';
    case 'toggle':
    case 'select':
      return typeof value === 'string' && field.options.includes(value)
        ? null
        : 'one of the listed values';
    case 'text':
      return textIssue(field, value);
    case 'number':
      return numberIssue(field, value);
    case 'nullable':
      return value === null ? null : invalidOf(field.inner, value);
    case 'list':
      return isStringList(value) ? null : 'a list of text';
    case 'group':
    case 'readonly':
      return null;
  }
};
