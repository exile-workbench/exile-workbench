// Loose section parse (S5 R22, R23, TS-MOD-19): the module's schema as declared, unknown keys at every depth named and left out, any other issue refused.
import type { Result } from '@exile-workbench/contracts';
import type { z } from 'zod';

export type LooseSection = {
  /** The schema's output for the section without its unknown keys. */
  readonly value: unknown;
  /** The section as the file holds it without its unknown keys: what a module parses itself (TS-MOD-19). */
  readonly input: unknown;
  /** `<section>.<path>.<key>` of each key the schema does not know. */
  readonly unknown: readonly string[];
};

export type LooseRefusal = {
  /** `<section>.<path>` of the failing field. */
  readonly zodPath: string;
  readonly message: string;
};

type Issue = z.core.$ZodIssue;

const pathText = (section: string, path: readonly PropertyKey[]): string =>
  [
    section,
    ...path.map((key) => (typeof key === 'symbol' ? (key.description ?? '') : String(key))),
  ].join('.');

const refusalOf = (section: string, issue: Issue | undefined): LooseRefusal => ({
  zodPath: pathText(section, issue?.path ?? []),
  message: issue?.message ?? 'invalid',
});

const objectAt = (root: unknown, path: readonly PropertyKey[]): object | null => {
  let node: unknown = root;
  for (const key of path) {
    node = typeof node === 'object' && node !== null ? Reflect.get(node, key) : undefined;
  }
  return typeof node === 'object' && node !== null ? node : null;
};

/**
 * Parses `raw` with `schema`. One zod parse reports every unknown key at every depth, so the keys are
 * stripped from a copy once and the copy parsed again. A failing known field refuses (R23).
 */
export const parseLoose = (
  section: string,
  schema: z.ZodType,
  raw: unknown,
): Result<LooseSection, LooseRefusal> => {
  const first = schema.safeParse(raw);
  if (first.success) {
    return { ok: true, value: { value: first.data, input: raw, unknown: [] } };
  }
  const refused = first.error.issues.find((issue) => issue.code !== 'unrecognized_keys');
  if (refused !== undefined) {
    return { ok: false, error: refusalOf(section, refused) };
  }
  const copy: unknown = structuredClone(raw);
  const unknown: string[] = [];
  for (const issue of first.error.issues) {
    const owner = objectAt(copy, issue.path);
    for (const key of issue.code === 'unrecognized_keys' ? issue.keys : []) {
      unknown.push(pathText(section, [...issue.path, key]));
      if (owner !== null) {
        Reflect.deleteProperty(owner, key);
      }
    }
  }
  const second = schema.safeParse(copy);
  return second.success
    ? { ok: true, value: { value: second.data, input: copy, unknown } }
    : { ok: false, error: refusalOf(section, second.error.issues[0]) };
};
