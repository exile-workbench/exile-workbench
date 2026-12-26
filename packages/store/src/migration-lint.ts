// The migration lint (S5 R4, AC10): every migration is additive and keeps the table rules of the spec's `data` section.
// eslint-disable-next-line no-restricted-imports -- the lint reads the handed migration folders' .sql files (S5 R4)
import { readdirSync, readFileSync } from 'node:fs';
import type { MigrationFolder } from './migrations.ts';

export type LintRule =
  | 'drop'
  | 'rename'
  | 'alter-drop'
  | 'not-null-without-default'
  | 'unique'
  | 'check'
  | 'references'
  | 'not-strict'
  | 'no-primary-key'
  | 'virtual-table'
  | 'trigger';

type LintFinding = { readonly file: string; readonly rule: LintRule };

export type LintResult = {
  readonly exitCode: 0 | 1 | 2;
  readonly findings: readonly LintFinding[];
};

// A comment, a quoted string or a quoted identifier: words inside them never match a rule.
// An unterminated quote or block comment stays in the text, so the lint errs towards a finding.
const NOT_FOUND = -1;

const endAfter = (sql: string, close: string, from: number): number => {
  const at = sql.indexOf(close, from);
  return at === NOT_FOUND ? NOT_FOUND : at + close.length;
};

// A doubled quote inside a quoted run is an escaped quote, not its end.
const quotedEnd = (sql: string, quote: string, from: number): number => {
  let end = endAfter(sql, quote, from);
  while (end !== NOT_FOUND && sql.charAt(end) === quote) {
    end = endAfter(sql, quote, end + 1);
  }
  return end;
};

const tokenEnd = (sql: string, at: number): number => {
  const pair = sql.slice(at, at + 2);
  if (pair === '--') {
    const newline = sql.indexOf('\n', at);
    return newline === NOT_FOUND ? sql.length : newline;
  }
  if (pair === '/*') {
    return endAfter(sql, '*/', at + 2);
  }
  const char = sql.charAt(at);
  switch (char) {
    case "'":
    case '"':
    case '`':
      return quotedEnd(sql, char, at + 1);
    case '[':
      return endAfter(sql, ']', at + 1);
    default:
      return NOT_FOUND;
  }
};

const blankOut = (token: string): string => {
  if (token.startsWith('--') || token.startsWith('/*')) {
    return ' ';
  }
  return token.startsWith("'") ? "''" : '""';
};

const stripCommentsAndQuotes = (sql: string): string => {
  let out = '';
  let at = 0;
  while (at < sql.length) {
    const end = tokenEnd(sql, at);
    if (end === NOT_FOUND) {
      out += sql.charAt(at);
      at += 1;
    } else {
      out += blankOut(sql.slice(at, end));
      at = end;
    }
  }
  return out;
};

// The column list and the table options of a CREATE TABLE: the body inside the first parenthesis pair, the options after it.
const splitCreateTable = (statement: string): { body: string; options: string } => {
  const open = statement.indexOf('(');
  if (open === -1) {
    return { body: '', options: '' };
  }
  let depth = 0;
  for (let at = open; at < statement.length; at += 1) {
    const char = statement.charAt(at);
    depth += char === '(' ? 1 : 0;
    depth -= char === ')' ? 1 : 0;
    if (depth === 0) {
      return { body: statement.slice(open + 1, at), options: statement.slice(at + 1) };
    }
  }
  return { body: statement.slice(open + 1), options: '' };
};

const alterRules = (statement: string): LintRule[] => {
  const rules: LintRule[] = [];
  if (/\bRENAME\b/i.test(statement)) {
    rules.push('rename');
  }
  if (/\bDROP\b/i.test(statement)) {
    rules.push('alter-drop');
  }
  const addsNotNull = /\bADD\b/i.test(statement) && /\bNOT\s+NULL\b/i.test(statement);
  if (addsNotNull && !/\bDEFAULT\b/i.test(statement)) {
    rules.push('not-null-without-default');
  }
  return rules;
};

const createTableRules = (statement: string): LintRule[] => {
  const { body, options } = splitCreateTable(statement);
  const rules: LintRule[] = [];
  if (!options.split(',').some((option) => option.trim().toUpperCase() === 'STRICT')) {
    rules.push('not-strict');
  }
  if (!/\bPRIMARY\s+KEY\b/i.test(body)) {
    rules.push('no-primary-key');
  }
  return rules;
};

const constraintRules = (statement: string): LintRule[] => {
  const rules: LintRule[] = [];
  if (/\bUNIQUE\b/i.test(statement)) {
    rules.push('unique');
  }
  if (/\bCHECK\b/i.test(statement)) {
    rules.push('check');
  }
  if (/\bREFERENCES\b/i.test(statement) || /\bFOREIGN\s+KEY\b/i.test(statement)) {
    rules.push('references');
  }
  return rules;
};

const statementRules = (statement: string): LintRule[] => {
  const head = statement.trim();
  const rules: LintRule[] = [];
  if (/^DROP\b/i.test(head)) {
    rules.push('drop');
  }
  if (/^ALTER\s+TABLE\b/i.test(head)) {
    rules.push(...alterRules(head));
  }
  if (/^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE\b/i.test(head)) {
    rules.push(...createTableRules(head));
  }
  // R4 STRICT rule and R27: a virtual table cannot be STRICT, a trigger writes behind the writer.
  if (/^CREATE\s+VIRTUAL\s+TABLE\b/i.test(head)) {
    rules.push('virtual-table');
  }
  if (/^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(head)) {
    rules.push('trigger');
  }
  return [...rules, ...constraintRules(head)];
};

const lintSql = (sql: string): LintRule[] => {
  const found = new Set<LintRule>();
  for (const statement of stripCommentsAndQuotes(sql).split(';')) {
    statementRules(statement).forEach((rule) => found.add(rule));
  }
  return [...found];
};

const byCodeUnit = (left: string, right: string): number => {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
};

const sqlFileNames = (dir: string): string[] | undefined => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort(byCodeUnit);
  } catch {
    return undefined;
  }
};

const readText = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** Lints each handed folder's *.sql files in name order: 0 clean, 1 any finding, 2 a folder or file that cannot be read. */
export const lintMigrations = (folders: readonly MigrationFolder[]): LintResult => {
  const findings: LintFinding[] = [];
  let unreadable = false;
  for (const { dir } of folders) {
    const listed = sqlFileNames(dir);
    unreadable ||= listed === undefined;
    const names = listed ?? [];
    const base = dir.endsWith('/') || dir.endsWith('\\') ? dir.slice(0, -1) : dir;
    for (const name of names) {
      const file = `${base}/${name}`;
      const sql = readText(file);
      unreadable ||= sql === undefined;
      lintSql(sql ?? '').forEach((rule) => findings.push({ file, rule }));
    }
  }
  if (unreadable) {
    return { exitCode: 2, findings };
  }
  return { exitCode: findings.length > 0 ? 1 : 0, findings };
};
