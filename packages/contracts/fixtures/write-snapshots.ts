// The S1 R24 snapshots: every exported zod schema of the six family indexes as a JSON Schema at
// packages/contracts/snapshots/<Name>.json, plus PRICE_RUN_VERSION.json = { version, priceRun }. Run as a script, it
// writes them: `node packages/contracts/fixtures/write-snapshots.ts`. The tests import the same functions.
// A snapshot `pattern` is the zod regex source: CurrencyId's compiles only with the `v` flag (S1 R24).
// Name: the export name without its `Schema` suffix. A schema exported twice under one name is listed once.
// Options: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }). `io: 'input'` snapshots what a parse
// accepts (a transform's input side), `unrepresentable: 'any'` writes {} for what JSON Schema cannot hold. Brands and
// refinements leave no trace in JSON Schema: a changed refinement does not move a snapshot.
// Text: 2-space JSON with a final LF, printed the way prettier prints JSON at width 100 (an object always opens a line,
// an array of scalars stays on one line when it fits), so `prettier --check` passes the files as written.
// PRICE_RUN_VERSION rule: a stored PriceRun snapshot that differs from the current one, with an unchanged version, fails
// when a member is removed (renamed = removed), a member becomes required, an object starts refusing unknown members, or
// a type, const or enum value is no longer accepted (integer counts as within number), a bound tightens (a raised or
// added minimum, exclusiveMinimum, minItems or minLength, a lowered or added maximum, exclusiveMaximum, maxItems or
// maxLength) or a pattern is added or changed, unless the change is a row of WIDENED_PATTERNS (S1 AC24, O1). The walk
// follows `properties`, `items`, `additionalProperties` and `anyOf`/`oneOf` branches; a `$ref` node accepts anything.
// Widened or added optional members do not demand a bump.
// The writer refuses to rewrite PRICE_RUN_VERSION.json over a narrowing with an unchanged version.
// eslint-disable-next-line no-restricted-imports -- readFixture refuses snapshots/ (not a fixtures/ folder): the writer lists, reads, writes and removes snapshot files
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import * as agent from '../src/agent/index.ts';
import * as bank from '../src/bank/index.ts';
import * as common from '../src/common/index.ts';
import * as error from '../src/error/index.ts';
import * as jobs from '../src/jobs/index.ts';
import * as marketWatch from '../src/market-watch/index.ts';
import { parseJsonText } from '../src/json.ts';
import * as ninja from '../src/ninja/index.ts';
import * as ninjaPoe1 from '../src/ninja-poe1/index.ts';
import * as plugins from '../src/plugins/index.ts';
import * as pob from '../src/pob/index.ts';
import type { Result } from '../src/result.ts';
import * as price from '../src/price/index.ts';
import * as sell from '../src/sell/index.ts';
import * as stash from '../src/stash/index.ts';
import * as status from '../src/status/index.ts';
import * as trade from '../src/trade/index.ts';
import * as trade2 from '../src/trade2/index.ts';
import * as vision from '../src/vision/index.ts';

export type Exports = Readonly<Record<string, unknown>>;

/** The family indexes by family name: the six of S1, S8's ninja, S10's jobs, S12b's market-watch, S15b's sell, S29's stash, S39's vision, S40's pob and S48's plugins. */
export const FAMILY_INDEXES: Readonly<Record<string, Exports>> = {
  common,
  trade2,
  trade,
  price,
  status,
  bank,
  error,
  agent,
  ninja,
  'ninja-poe1': ninjaPoe1,
  jobs,
  'market-watch': marketWatch,
  sell,
  stash,
  vision,
  pob,
  plugins,
} as const;

export type NamedSchema = { readonly name: string; readonly schema: z.ZodType };

export const VERSION_FILE = 'PRICE_RUN_VERSION.json';

/** packages/contracts/snapshots/ as an absolute path. */
export const snapshotDir = (): string => fileURLToPath(new URL('../snapshots/', import.meta.url));

const WIDTH = 100;

const ordinal = (a: string, b: string): number => Number(a > b) - Number(a < b);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every zod schema the given indexes export, by snapshot name, in name order. */
export const listSchemas = (indexes: Readonly<Record<string, Exports>>): NamedSchema[] => {
  const byName = new Map<string, z.ZodType>();
  for (const [family, index] of Object.entries(indexes)) {
    for (const [key, value] of Object.entries(index)) {
      if (!(value instanceof z.ZodType)) {
        continue;
      }
      const name = key.endsWith('Schema') ? key.slice(0, -'Schema'.length) : key;
      const seen = byName.get(name);
      if (seen !== undefined && seen !== value) {
        throw new Error(`two schemas are named ${name} (the second in ${family})`);
      }
      byName.set(name, value);
    }
  }
  return [...byName.entries()]
    .sort(([a], [b]) => ordinal(a, b))
    .map(([name, schema]) => ({ name, schema }));
};

/** Every exported schema of the contracts package. */
export const exportedSchemas = (): NamedSchema[] => listSchemas(FAMILY_INDEXES);

const isScalar = (value: unknown): boolean => value === null || typeof value !== 'object';

/** Where a value is printed: its line's indent, the characters before it and the characters after it on its line. */
type Spot = { readonly indent: string; readonly lead: number; readonly tail: number };

const tailOf = (i: number, count: number): number => (i < count - 1 ? 1 : 0);

const printArray = (items: readonly unknown[], spot: Spot): string => {
  if (items.length === 0) {
    return '[]';
  }
  if (items.every(isScalar)) {
    const flat = `[${items.map((v) => JSON.stringify(v)).join(', ')}]`;
    if (spot.lead + flat.length + spot.tail <= WIDTH) {
      return flat;
    }
  }
  const indent = `${spot.indent}  `;
  const lines = items.map(
    (v, i) =>
      `${indent}${print(v, { indent, lead: indent.length, tail: tailOf(i, items.length) })}`,
  );
  return `[\n${lines.join(',\n')}\n${spot.indent}]`;
};

const printObject = (value: Readonly<Record<string, unknown>>, spot: Spot): string => {
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return '{}';
  }
  const indent = `${spot.indent}  `;
  const lines = entries.map(([k, v], i) => {
    const head = `${indent}${JSON.stringify(k)}: `;
    return `${head}${print(v, { indent, lead: head.length, tail: tailOf(i, entries.length) })}`;
  });
  return `{\n${lines.join(',\n')}\n${spot.indent}}`;
};

function print(value: unknown, spot: Spot): string {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return printArray(items, spot);
  }
  return isRecord(value) ? printObject(value, spot) : JSON.stringify(value);
}

/** The stable text of a JSON value: prettier's JSON layout, 2 spaces, a final LF. */
export const printJson = (value: unknown): string =>
  `${print(value, { indent: '', lead: 0, tail: 0 })}\n`;

/** The JSON Schema of a schema, with the snapshot options. */
export const jsonSchemaOf = (schema: z.ZodType): Readonly<Record<string, unknown>> =>
  z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

/** The snapshot text of every named schema, by file name (`<Name>.json`). */
export const snapshotTexts = (schemas: readonly NamedSchema[]): Map<string, string> =>
  new Map(schemas.map(({ name, schema }) => [`${name}.json`, printJson(jsonSchemaOf(schema))]));

export type VersionFile = { readonly version: number; readonly priceRun: unknown };

/** The version file the current tree demands. */
export const currentVersionFile = (): VersionFile => ({
  version: price.PRICE_RUN_VERSION,
  priceRun: jsonSchemaOf(price.PriceRunSchema),
});

/** Reads a stored version file's text, or names why it is not one. */
export const readVersionFile = (text: string): Result<VersionFile, string> => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return { ok: false, error: `${VERSION_FILE} is not JSON: ${parsed.error}` };
  }
  const value = parsed.value;
  const version = isRecord(value) ? value['version'] : undefined;
  const priceRun = isRecord(value) ? value['priceRun'] : undefined;
  if (typeof version !== 'number' || !isRecord(priceRun)) {
    return { ok: false, error: `${VERSION_FILE} is not { version, priceRun }` };
  }
  return { ok: true, value: { version, priceRun } };
};

/** Every snapshot file that differs from, is missing in, or has no schema in the current texts, by file name. */
export const snapshotDrift = (
  current: ReadonlyMap<string, string>,
  stored: ReadonlyMap<string, string>,
): string[] => {
  const names = [...new Set([...current.keys(), ...stored.keys()])].sort(ordinal);
  return names.flatMap((file) => {
    const want = current.get(file);
    const have = stored.get(file);
    if (want === undefined) {
      return [`${file}: a snapshot without an exported schema`];
    }
    if (have === undefined) {
      return [`${file}: no snapshot`];
    }
    return want === have
      ? []
      : [`${file}: the schema changed and its snapshot was not regenerated`];
  });
};

// ---- PRICE_RUN_VERSION: narrowing between two JSON Schemas ----

type Node = Readonly<Record<string, unknown>>;

const branches = (node: unknown): Node[] => {
  if (!isRecord(node)) {
    return [];
  }
  const alternatives = [node['anyOf'], node['oneOf']].find((a) => Array.isArray(a));
  return Array.isArray(alternatives) ? alternatives.flatMap(branches) : [node];
};

const jsonType = (value: unknown): string => {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return Number.isInteger(value) ? 'integer' : typeof value;
};

/** What a node accepts: `type:<t>`, `const:<t>:<json>` or `any`. */
const accepted = (node: unknown): Set<string> => {
  const tokens = new Set<string>();
  for (const branch of branches(node)) {
    const values = 'const' in branch ? [branch['const']] : branch['enum'];
    const type = branch['type'];
    if (Array.isArray(values)) {
      const items: readonly unknown[] = values;
      for (const v of items) {
        tokens.add(`const:${jsonType(v)}:${JSON.stringify(v)}`);
      }
    } else if (typeof type === 'string') {
      tokens.add(`type:${type}`);
    } else {
      tokens.add('any');
    }
  }
  return tokens;
};

const covers = (tokens: ReadonlySet<string>, token: string): boolean => {
  if (tokens.has('any') || tokens.has(token)) {
    return true;
  }
  const type = token.startsWith('const:') ? (token.split(':')[1] ?? '') : token.slice(5);
  return tokens.has(`type:${type}`) || (type === 'integer' && tokens.has('type:number'));
};

const propertiesOf = (node: unknown): Map<string, unknown> =>
  new Map(
    branches(node).flatMap((b) => {
      const properties = b['properties'];
      return isRecord(properties) ? Object.entries(properties) : [];
    }),
  );

const requiredOf = (node: unknown): Set<string> =>
  new Set(
    branches(node).flatMap((b) => {
      const required: unknown = b['required'];
      return Array.isArray(required)
        ? required.filter((k): k is string => typeof k === 'string')
        : [];
    }),
  );

const isObject = (b: Node): boolean => b['type'] === 'object';
const closed = (node: unknown): boolean =>
  branches(node).some((b) => isObject(b) && b['additionalProperties'] === false);
const childAt = (node: unknown, member: 'items' | 'additionalProperties'): unknown =>
  branches(node)
    .map((b) => b[member])
    .find(isRecord);

/** How one old branch's members narrowed against one current branch (or the whole current node). */
const branchMemberNarrowings = (old: unknown, now: unknown, at: string): string[] => {
  const nowMembers = propertiesOf(now);
  const found: string[] = [];
  for (const [key, child] of propertiesOf(old)) {
    found.push(
      ...(nowMembers.has(key)
        ? narrowings(child, nowMembers.get(key), `${at}.${key}`)
        : [`${at}.${key} was removed`]),
    );
  }
  const required = requiredOf(old);
  for (const key of requiredOf(now)) {
    if (!required.has(key)) {
      found.push(`${at}.${key} became required`);
    }
  }
  if (closed(now) && !closed(old) && branches(old).some(isObject)) {
    found.push(`${at} now refuses unknown members`);
  }
  return found;
};

const hasMembers = (b: Node): boolean => isObject(b) || isRecord(b['properties']);

/**
 * Member narrowings per union branch (S13b D-S13b-X3): an old object branch narrows only when every current object
 * branch narrows it, reported against the closest one. A new branch with its own required members is a widening.
 */
const memberNarrowings = (old: unknown, now: unknown, at: string): string[] => {
  const nows = branches(now).filter(hasMembers);
  return branches(old)
    .filter(hasMembers)
    .flatMap((before) => {
      if (nows.length === 0) {
        return branchMemberNarrowings(before, now, at);
      }
      const [first = [], ...rest] = nows.map((after) => branchMemberNarrowings(before, after, at));
      return rest.reduce((best, n) => (n.length < best.length ? n : best), first);
    });
};

const childNarrowings = (old: unknown, now: unknown, at: string): string[] =>
  (['items', 'additionalProperties'] as const).flatMap((member) => {
    const before = childAt(old, member);
    const after = childAt(now, member);
    return before !== undefined && after !== undefined
      ? narrowings(before, after, `${at}[${member}]`)
      : [];
  });

const LOWER_BOUNDS = ['minimum', 'exclusiveMinimum', 'minItems', 'minLength'] as const;
const UPPER_BOUNDS = ['maximum', 'exclusiveMaximum', 'maxItems', 'maxLength'] as const;

const shown = (value: unknown): string => (value === undefined ? 'none' : JSON.stringify(value));

/** A pattern replaced by a wider successor: every string the old one matches, the new one matches. */
type PatternWidening = { readonly old: string; readonly now: string };

/**
 * The pattern changes that are no narrowing (S1 AC24, owner decision O1), each proven wider by the snapshots test over
 * the committed fixtures and strings drawn from the old class. Any other pattern change still demands a bump.
 */
export const WIDENED_PATTERNS: readonly PatternWidening[] = [
  // S19 R11 branch W: CurrencyId takes every Latin lower-case letter, NFC and NFKC, beside ASCII digits and `-`.
  { old: '^[a-z0-9-]{1,64}$', now: String.raw`^[[\p{Ll}&&\p{Script=Latin}]0-9\-]{1,64}$` },
] as const;

const isWidening = (old: unknown, now: unknown): boolean =>
  WIDENED_PATTERNS.some((w) => w.old === old && w.now === now);

/** How one typed branch tightened its bounds or pattern: a bound added or moved inward, a pattern added or changed. */
const branchBoundNarrowings = (old: Node, now: Node, at: string): string[] => {
  const found: string[] = [];
  for (const [keys, moved, tighter] of [
    [LOWER_BOUNDS, 'raised', (a: number, b: number) => b > a],
    [UPPER_BOUNDS, 'lowered', (a: number, b: number) => b < a],
  ] as const) {
    for (const key of keys) {
      const before = old[key];
      const after = now[key];
      if (typeof after === 'number' && (typeof before !== 'number' || tighter(before, after))) {
        found.push(`${at} ${key} ${moved} from ${shown(before)} to ${String(after)}`);
      }
    }
  }
  if (
    now['pattern'] !== undefined &&
    now['pattern'] !== old['pattern'] &&
    !isWidening(old['pattern'], now['pattern'])
  ) {
    found.push(`${at} pattern changed from ${shown(old['pattern'])} to ${shown(now['pattern'])}`);
  }
  return found;
};

const sameType = (a: unknown, b: unknown): boolean =>
  a === b || (a === 'integer' && b === 'number') || (a === 'number' && b === 'integer');

/**
 * Bound and pattern narrowings, branch by branch: an old typed branch narrows when every current branch of its type
 * is tighter (a type with no current branch is a lost type, reported by `accepted`).
 */
const boundNarrowings = (old: unknown, now: unknown, at: string): string[] =>
  branches(old).flatMap((before) => {
    const type = before['type'];
    if (typeof type !== 'string') {
      return [];
    }
    const each = branches(now)
      .filter((after) => sameType(type, after['type']))
      .map((after) => branchBoundNarrowings(before, after, at));
    return each.length > 0 && each.every((n) => n.length > 0) ? (each[0] ?? []) : [];
  });

/** Every way `now` accepts less than `old`, each with its member path under `at`. */
export const narrowings = (old: unknown, now: unknown, at: string): string[] => {
  const nowAccepts = accepted(now);
  const lost = [...accepted(old)]
    .filter((token) => !covers(nowAccepts, token))
    .map((token) => `${at} no longer accepts ${token}`);
  return [
    ...lost,
    ...boundNarrowings(old, now, at),
    ...memberNarrowings(old, now, at),
    ...childNarrowings(old, now, at),
  ];
};

/** Why the stored version file demands a PRICE_RUN_VERSION bump; empty when it does not. */
export const versionProblems = (stored: VersionFile, current: VersionFile): string[] => {
  if (stored.version !== current.version) {
    return [];
  }
  return narrowings(stored.priceRun, current.priceRun, 'PriceRun').map(
    (n) => `PriceRun: ${n} with PRICE_RUN_VERSION still ${String(current.version)}: bump it`,
  );
};

// ---- the files ----

/** The stored snapshot texts by file name, the version file included. */
export const readStoredSnapshots = (dir: string = snapshotDir()): Map<string, string> => {
  const files = readdirSync(dir, { withFileTypes: true }).filter(
    (d) => d.isFile() && d.name.endsWith('.json'),
  );
  return new Map(files.map((d) => [d.name, readFileSync(join(dir, d.name), 'utf8')]));
};

/** Every file the current tree demands: the schema snapshots and the version file. */
export const demandedSnapshots = (): Map<string, string> => {
  const texts = snapshotTexts(exportedSchemas());
  texts.set(VERSION_FILE, printJson(currentVersionFile()));
  return texts;
};

const write = (): number => {
  const dir = snapshotDir();
  mkdirSync(dir, { recursive: true });
  const stored = readStoredSnapshots(dir);
  const storedVersion = stored.get(VERSION_FILE);
  const version = storedVersion === undefined ? undefined : readVersionFile(storedVersion);
  if (version?.ok === false) {
    process.stderr.write(`${version.error}\n`);
    return 1;
  }
  const problems =
    version === undefined ? [] : versionProblems(version.value, currentVersionFile());
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`);
    return 1;
  }
  const demanded = demandedSnapshots();
  for (const file of stored.keys()) {
    if (!demanded.has(file)) {
      rmSync(join(dir, file));
    }
  }
  for (const [file, text] of demanded) {
    if (stored.get(file) !== text) {
      writeFileSync(join(dir, file), text);
    }
  }
  process.stdout.write(`${String(demanded.size)} snapshot files in ${dir}\n`);
  return 0;
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = write();
}
