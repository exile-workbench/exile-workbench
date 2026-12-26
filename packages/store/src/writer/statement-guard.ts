// The statement guard (S9 R2): a fail-closed judge of every SQL text on the writer connection, and a Proxy that applies it.
import type { MutableTable } from '../mutable-tables.ts';

type Refusal = { readonly ok: false; readonly reason: string };
export type Verdict = { readonly ok: true } | Refusal;

/** A statement or a member of the writer connection the guard refuses. Not a SQLite code, so an op refusal (S5 R7). */
export class StatementRefused extends Error {
  public readonly sql: string;

  public constructor(sql: string, reason: string) {
    super(`statement refused: ${reason}`);
    this.name = 'StatementRefused';
    this.sql = sql;
  }
}

type TokenKind = 'word' | 'quoted' | 'string' | 'number' | 'param' | 'op';

type Token = {
  readonly kind: TokenKind;
  /** A word lower-cased, a quoted identifier unquoted, anything else as written. */
  readonly text: string;
  /** A comment stood between this token and the one before it. */
  readonly afterComment: boolean;
};

// ASCII whitespace only: SQLite reads a byte past 0x7f as part of an identifier, so any other byte is unreadable here.
const LEXEMES: readonly (readonly [TokenKind | 'space' | 'comment', string])[] = [
  ['space', String.raw`[ \t\n\f\r]+`],
  ['comment', String.raw`--[^\n]*`],
  ['comment', String.raw`/\*[\s\S]*?\*/`],
  ['quoted', String.raw`"(?:[^"]|"")*"`],
  ['string', String.raw`'(?:[^']|'')*'`],
  [
    'number',
    String.raw`(?:0[xX][0-9a-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?![A-Za-z_])`,
  ],
  ['word', String.raw`[A-Za-z_][A-Za-z0-9_$]*`],
  ['param', String.raw`\?\d*|[:@$][A-Za-z_][A-Za-z0-9_]*`],
  // An unterminated block comment matches no lexeme: `/` before `*` is no operator.
  ['op', String.raw`->>|->|\|\||<<|>>|<=|>=|==|!=|<>|/(?!\*)|[(),;.=<>+\-*%&|~]`],
] as const;

const tokenText = (kind: TokenKind, raw: string): string => {
  if (kind === 'word') {
    return raw.toLowerCase();
  }
  return kind === 'quoted' ? raw.slice(1, -1).replaceAll('""', '"') : raw;
};

type Tokenized = {
  readonly tokens: readonly Token[];
  /** The offset of the first byte no lexeme reads (an unterminated comment or quote too), -1 when every byte was read. */
  readonly unreadableAt: number;
};

/** Tokens without comments and spaces. */
const tokenize = (sql: string): Tokenized => {
  const patterns = LEXEMES.map(
    ([kind, source]) => [kind, new RegExp(`^(?:${source})`, 'u')] as const,
  );
  const tokens: Token[] = [];
  let at = 0;
  let afterComment = false;
  while (at < sql.length) {
    const rest = sql.slice(at);
    const hit = patterns
      .map(([kind, pattern]) => ({ kind, raw: pattern.exec(rest)?.[0] ?? '' }))
      .find((candidate) => candidate.raw !== '');
    if (hit === undefined) {
      return { tokens, unreadableAt: at };
    }
    at += hit.raw.length;
    if (hit.kind === 'comment') {
      afterComment = true;
    } else if (hit.kind !== 'space') {
      tokens.push({ kind: hit.kind, text: tokenText(hit.kind, hit.raw), afterComment });
      afterComment = false;
    }
  }
  return { tokens, unreadableAt: -1 };
};

const ADMIT: Verdict = { ok: true } as const;
const refuse = (reason: string): Refusal => ({ ok: false, reason });

const isWord = (token: Token | undefined, word: string): boolean =>
  token?.kind === 'word' && token.text === word;
const isOp = (token: Token | undefined, op: string): boolean =>
  token?.kind === 'op' && token.text === op;

// Words that end a SET value at paren depth 0: the clauses that may follow a SET list.
const SET_LIST_END: readonly string[] = [
  'where',
  'from',
  'returning',
  'on',
  'order',
  'limit',
] as const;

// The clause words that may follow the SET list of an UPDATE and of an upsert's DO UPDATE.
const UPDATE_FOLLOWERS: readonly string[] = [
  'where',
  'from',
  'returning',
  'order',
  'limit',
] as const;
const UPSERT_FOLLOWERS: readonly string[] = ['where', 'on', 'returning'] as const;

/**
 * The index past the value expression starting at `start`: the first `,` or clause word at depth 0. -1 when the list
 * cannot be split with certainty: unbalanced parens, a clause word that cannot follow this SET list, or the FROM of
 * `IS [NOT] DISTINCT FROM`, an operator inside the value.
 */
const valueEnd = (
  tokens: readonly Token[],
  start: number,
  followers: readonly string[],
): number => {
  let depth = 0;
  for (let i = start; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (depth === 0 && isOp(token, ',')) {
      return i;
    }
    if (depth === 0 && token?.kind === 'word' && SET_LIST_END.includes(token.text)) {
      return followers.includes(token.text) && !isWord(tokens[i - 1], 'distinct') ? i : -1;
    }
    depth += Number(isOp(token, '(')) - Number(isOp(token, ')'));
    if (depth < 0) {
      return -1;
    }
  }
  return depth === 0 ? tokens.length : -1;
};

const valueAdmitted = (
  rule: MutableTable['set'][number]['value'],
  value: readonly Token[],
): boolean => {
  if (rule === 'any') {
    return true;
  }
  const [only, ...rest] = value;
  if (only === undefined || rest.length > 0) {
    return false;
  }
  return rule === 'null' ? isWord(only, 'null') : only.kind === 'string' && only.text === "''";
};

/** A SET list's table entry and the clause words that may follow the list. */
type SetList = { readonly entry: MutableTable; readonly followers: readonly string[] };

/** Judges one `"<c>" = <v>` at `at`: one double-quoted listed column, no comment before it. The index past its value, or the refusal. */
const judgeTarget = (
  tokens: readonly Token[],
  at: number,
  { entry, followers }: SetList,
): { readonly ok: true; readonly end: number } | Refusal => {
  const target = tokens[at];
  if (target?.kind !== 'quoted') {
    return refuse(`a SET target of ${entry.table} is not one double-quoted identifier`);
  }
  if (target.afterComment) {
    return refuse(`a comment stands before the SET target "${target.text}"`);
  }
  const column = entry.set.find((c) => c.column === target.text);
  if (column === undefined) {
    return refuse(`column ${entry.table}.${target.text} is not settable`);
  }
  if (!isOp(tokens[at + 1], '=')) {
    return refuse(`SET "${target.text}" has no =`);
  }
  const end = valueEnd(tokens, at + 2, followers);
  if (end === -1) {
    return refuse(`the SET list of ${entry.table} cannot be split with certainty`);
  }
  if (end === at + 2) {
    return refuse(`SET "${target.text}" has no value`);
  }
  return valueAdmitted(column.value, tokens.slice(at + 2, end))
    ? { ok: true, end }
    : refuse(`SET "${target.text}" takes only a ${column.value} value`);
};

/** Judges the SET list from `start` (the token after SET): every target judged, the list split at depth-0 commas only. */
const judgeSetList = (tokens: readonly Token[], start: number, list: SetList): Verdict => {
  for (let i = start; ;) {
    const judged = judgeTarget(tokens, i, list);
    if (!judged.ok) {
      return judged;
    }
    if (!isOp(tokens[judged.end], ',')) {
      return ADMIT;
    }
    i = judged.end + 1;
  }
};

const settable = (list: readonly MutableTable[], table: string): MutableTable | undefined =>
  list.find((entry) => entry.table === table && entry.set.length > 0);

/** `UPDATE "<t>" SET "<c>" = <v>, ...` only, the table quoted, unqualified and listed with a non-empty set. */
const judgeUpdate = (tokens: readonly Token[], list: readonly MutableTable[]): Verdict => {
  const table = tokens[1];
  if (table?.kind !== 'quoted' || !isWord(tokens[2], 'set')) {
    return refuse('an UPDATE must read UPDATE "<table>" SET');
  }
  const entry = settable(list, table.text);
  return entry === undefined
    ? refuse(`table ${table.text} takes no UPDATE`)
    : judgeSetList(tokens, 3, { entry, followers: UPDATE_FOLLOWERS });
};

/** `DELETE FROM "<t>"` only where the entry allows a delete. */
const judgeDelete = (tokens: readonly Token[], list: readonly MutableTable[]): Verdict => {
  const table = tokens[2];
  if (!isWord(tokens[1], 'from') || table?.kind !== 'quoted' || isOp(tokens[3], '.')) {
    return refuse('a DELETE must read DELETE FROM "<table>"');
  }
  return list.some((entry) => entry.table === table.text && entry.delete)
    ? ADMIT
    : refuse(`table ${table.text} takes no DELETE`);
};

/** Each `DO UPDATE SET` from `from` (the token after the INSERT's table), judged against the table's entry. */
const judgeUpserts = (
  tokens: readonly Token[],
  from: number,
  list: readonly MutableTable[],
): Verdict => {
  const table = tokens[from - 1]?.text ?? '';
  for (let i = from; i < tokens.length; i += 1) {
    if (isWord(tokens[i], 'update')) {
      if (
        !isWord(tokens[i - 1], 'do') ||
        !isWord(tokens[i + 1], 'set') ||
        isOp(tokens[from], '.')
      ) {
        return refuse('an UPDATE inside an INSERT must read DO UPDATE SET on an unqualified table');
      }
      const entry = settable(list, table);
      const verdict =
        entry === undefined
          ? refuse(`table ${table} takes no UPDATE`)
          : judgeSetList(tokens, i + 2, { entry, followers: UPSERT_FOLLOWERS });
      if (!verdict.ok) {
        return verdict;
      }
    }
  }
  return ADMIT;
};

/** `INSERT [OR <not REPLACE>] INTO <t>`, each `DO UPDATE SET` judged against the target's entry. */
const judgeInsert = (tokens: readonly Token[], list: readonly MutableTable[]): Verdict => {
  const conflict = isWord(tokens[1], 'or');
  if (conflict && isWord(tokens[2], 'replace')) {
    return refuse('INSERT OR REPLACE is a hidden delete');
  }
  const into = conflict ? 3 : 1;
  const table = tokens[into + 1];
  if (!isWord(tokens[into], 'into') || (table?.kind !== 'word' && table?.kind !== 'quoted')) {
    return refuse('an INSERT must read INSERT INTO <table>');
  }
  return judgeUpserts(tokens, into + 2, list);
};

// S9 R2's PRAGMA forms. Anything else, the ones that change the database first, is refused.
const PRAGMA_BARE: readonly string[] = [
  'synchronous',
  'journal_mode',
  'user_version',
  'page_count',
  'freelist_count',
  'data_version',
  'quick_check',
  'integrity_check',
] as const;
const PRAGMA_OF_NAME: readonly string[] = ['table_info', 'index_list', 'index_info'] as const;
const PRAGMA_SET: readonly (readonly [string, readonly string[]])[] = [
  ['synchronous', ['normal', 'full']],
] as const;
const PRAGMA_CALL: readonly (readonly [string, readonly string[]])[] = [
  ['wal_checkpoint', ['passive', 'truncate']],
] as const;

const allows = (
  forms: readonly (readonly [string, readonly string[]])[],
  name: string,
  arg: string,
): boolean => forms.some(([pragma, args]) => pragma === name && args.includes(arg));

const pragmaAdmitted = (name: string, rest: readonly Token[]): boolean => {
  const [first, arg, close, ...tail] = rest;
  if (first === undefined) {
    return PRAGMA_BARE.includes(name);
  }
  if (isOp(first, '=') && arg?.kind === 'word' && close === undefined) {
    return allows(PRAGMA_SET, name, arg.text);
  }
  if (!isOp(first, '(') || !isOp(close, ')') || tail.length > 0 || arg === undefined) {
    return false;
  }
  if (PRAGMA_OF_NAME.includes(name)) {
    return arg.kind === 'word' || arg.kind === 'quoted' || arg.kind === 'string';
  }
  return arg.kind === 'word' && allows(PRAGMA_CALL, name, arg.text);
};

const judgePragma = (tokens: readonly Token[]): Verdict => {
  const name = tokens[1];
  if (name?.kind !== 'word' || isOp(tokens[2], '.')) {
    return refuse('a PRAGMA must name one unqualified pragma');
  }
  return pragmaAdmitted(name.text, tokens.slice(2))
    ? ADMIT
    : refuse(`PRAGMA ${name.text} in this form is refused`);
};

const ADMITTED_LEADS: readonly string[] = [
  'select',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
] as const;

const judgeOne = (tokens: readonly Token[], list: readonly MutableTable[]): Verdict => {
  const lead = tokens[0];
  if (lead?.kind !== 'word') {
    return refuse('a statement must open with a keyword');
  }
  if (ADMITTED_LEADS.includes(lead.text)) {
    return ADMIT;
  }
  switch (lead.text) {
    case 'insert':
      return judgeInsert(tokens, list);
    case 'update':
      return judgeUpdate(tokens, list);
    case 'delete':
      return judgeDelete(tokens, list);
    case 'pragma':
      return judgePragma(tokens);
    case 'with':
      return refuse('a WITH clause is refused: it can open an UPDATE, DELETE or INSERT');
    case 'replace':
      return refuse('REPLACE is a hidden delete');
    default:
      return refuse(`a ${lead.text} statement is refused`);
  }
};

/** S9 R2, pure: admits only the forms R2 lists, refuses a text it cannot read or holding more than one statement. */
export const judgeStatement = (sql: string, list: readonly MutableTable[]): Verdict => {
  const { tokens, unreadableAt } = tokenize(sql);
  if (unreadableAt !== -1) {
    return refuse(`unreadable text at offset ${String(unreadableAt)}`);
  }
  const semicolon = tokens.findIndex((token) => isOp(token, ';'));
  if (semicolon !== -1 && semicolon !== tokens.length - 1) {
    return refuse('more than one statement');
  }
  const statement = semicolon === -1 ? tokens : tokens.slice(0, -1);
  // A table-valued pragma (`pragma_optimize`, ...) runs its PRAGMA inside any statement, so none is admitted here.
  // Every kind is read: SQLite takes a single-quoted string in table position as an identifier.
  const pragmaTable = statement.find((token) => {
    const text = token.kind === 'string' ? token.text.slice(1, -1) : token.text;
    return text.toLowerCase().startsWith('pragma_');
  });
  if (pragmaTable !== undefined) {
    return refuse(`the table-valued pragma ${pragmaTable.text} is refused`);
  }
  return statement.length === 0 ? refuse('an empty statement') : judgeOne(statement, list);
};
