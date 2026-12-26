// The store source scan and the mutable-table schema check (S9 R3): each R3 word judged by its folder's module entries.
// eslint-disable-next-line no-restricted-imports -- the scan reads every store source file from disk (S9 R3)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { MutableTable } from '../src/mutable-tables.ts';
import { sourceLiterals, type LiteralText } from '@exile-workbench/config/testing/source-literals';

type ScanHit = {
  readonly file: string;
  readonly line: number;
  readonly word: string;
  readonly folder: string;
};

type ScanResult = {
  readonly files: number;
  readonly hits: readonly ScanHit[];
  readonly failures: readonly string[];
  readonly skipped: readonly string[];
};

type ScanOptions = {
  readonly root: string;
  readonly folderModules: Readonly<Record<string, string>>;
  readonly list: readonly MutableTable[];
  readonly moduleTables: Readonly<Record<string, readonly string[]>>;
};

type ColumnRow = { name: string; type: string; notnull: number };

type SqlToken = {
  readonly kind: 'word' | 'name' | 'punct';
  readonly value: string;
  readonly at: number;
};
type Found = { readonly at: number; readonly word: string };

/** The query builder's write calls, as an identifier. */
const BUILDER_WORDS: readonly string[] = [
  'updateTable',
  'deleteFrom',
  'replaceInto',
  'orReplace',
  'doUpdateSet',
] as const;
/** S9 R3's words as written in a literal: a bare verb (`'UPDATE'`) or a builder key (`db['deleteFrom']`). */
const LITERAL_WORD =
  /\b(?:UPDATE|DELETE|REPLACE|updateTable|deleteFrom|replaceInto|orReplace|doUpdateSet)\b/gu;
/** Tried in order at each offset: SQL comments and string values are skipped, a quoted or bracketed name is one name. */
const SQL_TOKEN_RULES = [
  { kind: 'skip', pattern: /^(?:\s+|--[^\n]*)/u },
  { kind: 'skip', pattern: /^\/\*[\s\S]*?(?:\*\/|$)/u },
  { kind: 'skip', pattern: /^'(?:[^']|'')*'?/u },
  { kind: 'word', pattern: /^[a-z_][\w$]*/iu },
  { kind: 'name', pattern: /^(?:"(?:[^"]|"")*"?|`[^`]*`?|\[[^\]]*\]?)/u },
  { kind: 'punct', pattern: /^[\s\S]/u },
] as const;
const UPDATE_WORDS: readonly string[] = ['UPDATE', 'updateTable', 'doUpdateSet'] as const;
const DELETE_WORDS: readonly string[] = ['DELETE', 'deleteFrom'] as const;
/** R3: these files name the forms they judge, so the scan skips them by name. */
const SKIP_BY_NAME: readonly string[] = ['writer/statement-guard.ts', 'mutable-tables.ts'] as const;

const sourceFiles = (root: string): readonly string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter(
      (path) =>
        path.endsWith('.ts') && !path.endsWith('.test.ts') && !path.startsWith('generated/'),
    )
    .toSorted((a, b) => (a < b ? -1 : Number(a > b)));

/** Why a hit fails, or `undefined` when its folder's module owns an entry that allows the word. */
const judgeHit = (hit: ScanHit, options: ScanOptions): string | undefined => {
  if (hit.folder === '') {
    return 'a root file';
  }
  const module = options.folderModules[hit.folder];
  if (module === undefined) {
    return `${hit.folder}/ unmapped`;
  }
  const tables = options.moduleTables[module] ?? [];
  const entries = options.list.filter((entry) => tables.includes(entry.table));
  if (UPDATE_WORDS.includes(hit.word)) {
    return entries.some((entry) => entry.set.length > 0)
      ? undefined
      : `module ${module} owns no entry with a set`;
  }
  if (DELETE_WORDS.includes(hit.word)) {
    return entries.some((entry) => entry.delete) ? undefined : `module ${module} owns no delete`;
  }
  return 'REPLACE is a hidden delete';
};

const sourceAt = (sql: LiteralText, at: number): number => {
  const segment = sql.map.findLast((entry) => entry.textAt <= at) ?? { textAt: 0, srcAt: 0 };
  return segment.srcAt + at - segment.textAt;
};

const sqlTokens = (text: string): readonly SqlToken[] => {
  const tokens: SqlToken[] = [];
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    // The punct rule takes any one character, so every step moves on.
    const [kind, value] = SQL_TOKEN_RULES.map(
      (rule) => [rule.kind, rule.pattern.exec(rest)?.[0] ?? ''] as const,
    ).find(([, match]) => match !== '') ?? ['punct', rest.slice(0, 1)];
    if (kind !== 'skip') {
      tokens.push({ kind, value: kind === 'word' ? value.toLowerCase() : value, at });
    }
    at += value.length;
  }
  return tokens;
};

const isWord = (token: SqlToken | undefined, value: string): token is SqlToken =>
  token?.kind === 'word' && token.value === value;
const isName = (token: SqlToken | undefined): boolean =>
  token?.kind === 'name' || (token?.kind === 'word' && token.value !== 'set');

/** The index after an UPDATE target `[OR x] [schema.]table [AS alias] [INDEXED BY i | NOT INDEXED]`, -1 for none. */
const afterUpdateTarget = (tokens: readonly SqlToken[], from: number): number => {
  let index = isWord(tokens[from], 'or') ? from + 2 : from;
  if (!isName(tokens[index])) {
    return -1;
  }
  index += 1;
  if (tokens[index]?.kind === 'punct' && tokens[index]?.value === '.') {
    index += 2;
  }
  if (isWord(tokens[index], 'as')) {
    index += 2;
  }
  if (isWord(tokens[index], 'indexed') && isWord(tokens[index + 1], 'by')) {
    index += 3;
  } else if (isWord(tokens[index], 'not') && isWord(tokens[index + 1], 'indexed')) {
    index += 2;
  }
  return index;
};

/** The R3 statement forms in one SQL text, at their offsets in it, keywords in any case. */
const sqlFinds = (tokens: readonly SqlToken[]): readonly Found[] =>
  tokens.flatMap((token, index): Found[] => {
    const next = tokens[index + 1];
    if (token.kind !== 'word') {
      return [];
    }
    switch (token.value) {
      case 'delete':
        return isWord(next, 'from') ? [{ at: token.at, word: 'DELETE' }] : [];
      case 'replace':
        return isWord(next, 'into') ? [{ at: token.at, word: 'REPLACE' }] : [];
      case 'or':
        return isWord(next, 'replace') ? [{ at: next.at, word: 'REPLACE' }] : [];
      case 'do':
        return isWord(next, 'update') ? [{ at: next.at, word: 'UPDATE' }] : [];
      case 'update':
        return isWord(tokens[afterUpdateTarget(tokens, index + 1)], 'set')
          ? [{ at: token.at, word: 'UPDATE' }]
          : [];
      default:
        return [];
    }
  });

const fileHits = (root: string, file: string): readonly ScanHit[] => {
  const slash = file.indexOf('/');
  const folder = slash === -1 ? '' : file.slice(0, slash);
  const text = readFileSync(join(root, file), 'utf8');
  const { texts, identifiers } = sourceLiterals(text);
  const builder = identifiers
    .filter(({ name }) => BUILDER_WORDS.includes(name))
    .map(({ at, name }) => ({ at, word: name }));
  const sql = texts.flatMap((sqlText) =>
    [
      ...sqlFinds(sqlTokens(sqlText.text)),
      ...[...sqlText.text.matchAll(LITERAL_WORD)].map((match) => ({
        at: match.index,
        word: match[0],
      })),
    ].map(({ at, word }) => ({ at: sourceAt(sqlText, at), word })),
  );
  // A word two forms find (`or replace into`, `UPDATE` as a word and as a form) is one hit.
  const unique = new Map(
    [...builder, ...sql].map((found) => [`${String(found.at)}:${found.word}`, found]),
  );
  return [...unique.values()]
    .toSorted((a, b) => a.at - b.at)
    .map(({ at, word }) => ({
      file,
      line: text.slice(0, at).split('\n').length,
      word,
      folder,
    }));
};

/** S9 R3: every R3 word in the non-test `.ts` files under `root`, each failure naming file, line and folder. */
export const scanStoreSource = (options: ScanOptions): ScanResult => {
  const all = sourceFiles(options.root);
  const read = all.filter((file) => !SKIP_BY_NAME.includes(file));
  const hits = read.flatMap((file) => fileHits(options.root, file));
  const failures = hits.flatMap((hit) => {
    const why = judgeHit(hit, options);
    return why === undefined
      ? []
      : [`${hit.file}:${String(hit.line)}: ${hit.word} in folder ${hit.folder}/: ${why}`];
  });
  return {
    files: read.length,
    hits,
    failures,
    skipped: all.filter((file) => SKIP_BY_NAME.includes(file)),
  };
};

/** S9 R3: each entry's table and columns against `PRAGMA table_info`, a failure naming the entry. */
export const checkMutableTables = (
  db: Database.Database,
  list: readonly MutableTable[],
): readonly string[] =>
  list.flatMap((entry) => {
    const columns = db
      .prepare<[string], ColumnRow>('SELECT name, type, "notnull" FROM pragma_table_info(?)')
      .all(entry.table);
    if (columns.length === 0) {
      return [`entry ${entry.table}: no such table in the full schema`];
    }
    return entry.set.flatMap(({ column, value }) => {
      const found = columns.find((row) => row.name === column);
      if (found === undefined) {
        return [`entry ${entry.table}.${column}: no such column`];
      }
      if (value === 'null' && found.notnull === 1) {
        return [`entry ${entry.table}.${column}: value null on a NOT NULL column`];
      }
      if (value === 'empty' && found.type !== 'TEXT') {
        return [`entry ${entry.table}.${column}: value empty on column type ${found.type}`];
      }
      return [];
    });
  });
