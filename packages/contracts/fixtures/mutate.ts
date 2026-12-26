// The mutation kit (S1 R25): a SchemaCase names a schema, its parse, its fixtures and mutation rows, and runCase reports each row as passed or failed.
// A fixture `file` is a repo-relative path read through readFixture, with an optional `#<JSON pointer>` (RFC 6901) into
// the file's JSON. A string met on the pointer's way, the last step included, is decoded as JSON text, so
// `trade2/b1.json#/body` is the recorded answer and `price/page-price-item-poe2.json#/cases/ringExalted` one case.
// A fixture row passes when the parse is ok. A mutation row edits a copy of its fixture at `path` and passes only when
// the parse fails with a ContractViolation holding an issue at that path. A row adding an unknown member needs that
// exact path. Any other row also passes at an ancestor: an array cap is reported at the array, an object refine
// (band low <= high) at the object, a failed union at the element.
// A case that cannot be applied (an unknown fixture label, a path that does not exist, a set without a value) throws:
// that is a broken table, not a schema outcome.
import { readFixture } from '@exile-workbench/config/testing';
import type { z } from 'zod';
import type { ContractViolation } from '../src/common/violation.ts';
import { parseJsonText } from '../src/json.ts';
import type { Result } from '../src/result.ts';

export type PathKey = string | number;

export type FixtureRef = {
  readonly file: string;
  readonly label: string;
};

export type MutationRow = {
  readonly fixture: string;
  readonly label: string;
  readonly path: readonly PathKey[];
  readonly op: 'delete' | 'set';
  readonly value?: unknown;
  /** Optional members the fixture gets first, for a rule over two of them. */
  readonly members?: Readonly<Record<string, unknown>>;
};

export type SchemaCase = {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly parse: (raw: unknown) => Result<unknown, ContractViolation>;
  readonly fixtures: readonly FixtureRef[];
  readonly mutations: readonly MutationRow[];
};

export type RowOutcome = {
  readonly schemaCase: string;
  readonly row: 'fixture' | 'mutation';
  readonly label: string;
  readonly passed: boolean;
  readonly detail: string;
};

const broken = (schemaCase: string, why: string): Error =>
  new Error(`SchemaCase ${schemaCase}: ${why}. Fix the case table.`);

const decodeJson = (text: string, where: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`${where} is not JSON text: ${parsed.error}`);
  }
  return parsed.value;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const unescapeToken = (token: string): string => token.replaceAll('~1', '/').replaceAll('~0', '~');

const childOf = (value: unknown, token: string, where: string): unknown => {
  if (Array.isArray(value) && /^(0|[1-9]\d*)$/.test(token)) {
    const items: readonly unknown[] = value;
    const index = Number(token);
    if (index < items.length) {
      return items[index];
    }
  }
  if (isRecord(value) && Object.hasOwn(value, token)) {
    return value[token];
  }
  throw new Error(`${where}: no member ${token}`);
};

/** Reads a fixture reference `path[#pointer]` into its JSON value. */
const loadFixture = (file: string): unknown => {
  const hashAt = file.indexOf('#');
  const path = hashAt === -1 ? file : file.slice(0, hashAt);
  const pointer = hashAt === -1 ? '' : file.slice(hashAt + 1);
  if (pointer !== '' && !pointer.startsWith('/')) {
    throw new Error(`${file}: a JSON pointer starts with /`);
  }
  const tokens = pointer === '' ? [] : pointer.slice(1).split('/').map(unescapeToken);
  let value = decodeJson(readFixture(path), file);
  for (const token of tokens) {
    value = childOf(typeof value === 'string' ? decodeJson(value, file) : value, token, file);
  }
  return tokens.length > 0 && typeof value === 'string' ? decodeJson(value, file) : value;
};

type Edit = { readonly op: 'delete' | 'set'; readonly value: unknown };

const editArray = (items: readonly unknown[], index: number, edit: Edit): unknown[] => {
  if (edit.op === 'delete') {
    if (index >= items.length) {
      throw new Error(`no element ${String(index)} to delete`);
    }
    return items.filter((_, i) => i !== index);
  }
  // A set one past the end appends: the way a table writes "11 entries" into a 10-entry array.
  if (index > items.length) {
    throw new Error(`element ${String(index)} is past the end`);
  }
  return [...items.slice(0, index), edit.value, ...items.slice(index + 1)];
};

const editRecord = (
  record: Readonly<Record<string, unknown>>,
  key: string,
  edit: Edit,
): Record<string, unknown> => {
  if (edit.op === 'set') {
    return { ...record, [key]: edit.value };
  }
  if (!Object.hasOwn(record, key)) {
    throw new Error(`no member ${key} to delete`);
  }
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
};

const editAt = (value: unknown, key: PathKey, edit: Edit): unknown => {
  if (Array.isArray(value) && typeof key === 'number') {
    return editArray(value, key, edit);
  }
  if (isRecord(value) && typeof key === 'string') {
    return editRecord(value, key, edit);
  }
  throw new Error(`member ${String(key)} does not fit the value at its parent`);
};

/** Returns a copy of `value` with `edit` applied at `path`; the input is never changed. */
const applyAt = (value: unknown, path: readonly PathKey[], edit: Edit): unknown => {
  const [key, ...rest] = path;
  if (key === undefined) {
    throw new Error('a mutation path names at least one member');
  }
  if (rest.length === 0) {
    return editAt(value, key, edit);
  }
  const child = childOf(value, String(key), 'mutation path');
  return editAt(value, key, { op: 'set', value: applyAt(child, rest, edit) });
};

const isAtOrAbove = (issuePath: readonly PathKey[], path: readonly PathKey[]): boolean =>
  issuePath.length <= path.length && issuePath.every((key, i) => key === path[i]);

const isAt = (issuePath: readonly PathKey[], path: readonly PathKey[]): boolean =>
  issuePath.length === path.length && isAtOrAbove(issuePath, path);

/** True when a set row adds a member its object did not have: an unknown member. */
const addsMember = (value: unknown, row: MutationRow): boolean => {
  const key = row.path.at(-1);
  const parent = row.path
    .slice(0, -1)
    .reduce((v: unknown, k) => childOf(v, String(k), 'mutation path'), value);
  return (
    row.op === 'set' && typeof key === 'string' && isRecord(parent) && !Object.hasOwn(parent, key)
  );
};

const describeIssues = (violation: ContractViolation): string =>
  violation.issues.map((issue) => `${JSON.stringify(issue.path)} ${issue.message}`).join('; ');

const fixtureOutcome = (schemaCase: SchemaCase, ref: FixtureRef): RowOutcome => {
  const result = schemaCase.parse(loadFixture(ref.file));
  return {
    schemaCase: schemaCase.name,
    row: 'fixture',
    label: ref.label,
    passed: result.ok,
    detail: result.ok ? 'parsed' : `refused: ${describeIssues(result.error)}`,
  };
};

const mutationOutcome = (schemaCase: SchemaCase, row: MutationRow): RowOutcome => {
  const ref = schemaCase.fixtures.find((f) => f.label === row.fixture);
  if (ref === undefined) {
    throw broken(schemaCase.name, `mutation ${row.label} names an unknown fixture ${row.fixture}`);
  }
  if (row.op === 'set' && row.value === undefined) {
    throw broken(schemaCase.name, `mutation ${row.label} sets no value`);
  }
  const original = Object.entries(row.members ?? {}).reduce(
    (value, [key, member]) => applyAt(value, [key], { op: 'set', value: member }),
    loadFixture(ref.file),
  );
  const holds = addsMember(original, row) ? isAt : isAtOrAbove;
  const mutated = applyAt(original, row.path, { op: row.op, value: row.value });
  const result = schemaCase.parse(mutated);
  const outcome = { schemaCase: schemaCase.name, row: 'mutation', label: row.label } as const;
  if (result.ok) {
    return { ...outcome, passed: false, detail: 'the mutated value parsed' };
  }
  const atPath = result.error.issues.some((issue) => holds(issue.path, row.path));
  return {
    ...outcome,
    passed: atPath,
    detail: `${atPath ? 'refused at the path' : 'refused elsewhere'}: ${describeIssues(result.error)}`,
  };
};

/** Runs every fixture and mutation row of a case and reports each one. */
export const runCase = (schemaCase: SchemaCase): RowOutcome[] => [
  ...schemaCase.fixtures.map((ref) => fixtureOutcome(schemaCase, ref)),
  ...schemaCase.mutations.map((row) => mutationOutcome(schemaCase, row)),
];
