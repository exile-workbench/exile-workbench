// S9 R2: the writer connection and its Statements behind Proxies (Proxy pattern) that apply the statement guard.
import type Database from 'better-sqlite3';
import type { MutableTable } from '../mutable-tables.ts';
import { judgeStatement, StatementRefused, type Verdict } from './statement-guard.ts';

// The members a guarded handle forwards as they are: state reads and close.
const FORWARDED: readonly string[] = [
  'inTransaction',
  'open',
  'memory',
  'name',
  'readonly',
] as const;

/** The judge with its per-text cache: answers the text, throws `StatementRefused` on a refusal. */
const createCheck = (list: readonly MutableTable[]): ((sql: unknown) => string) => {
  const verdicts = new Map<string, Verdict>();
  return (sql) => {
    if (typeof sql !== 'string') {
      throw new StatementRefused(String(sql), 'the SQL text is not a string');
    }
    let verdict = verdicts.get(sql);
    if (verdict === undefined) {
      verdict = judgeStatement(sql, list);
      verdicts.set(sql, verdict);
    }
    if (!verdict.ok) {
      throw new StatementRefused(sql, verdict.reason);
    }
    return sql;
  };
};

/** Reflection on the handle would hand out its own properties, the raw native connection among them. */
const refuseReflection = (trap: string): never => {
  throw new StatementRefused(`<${trap}>`, `the writer connection refuses ${trap}`);
};

/** Every Proxy trap but `get`, each refusing: a trap left undefined would fall through to the raw target. */
const refusingTraps = <T extends object>(
  prefix: string,
): Required<Omit<ProxyHandler<T>, 'get'>> => {
  const no = (trap: string) => (): never => refuseReflection(`${prefix}${trap}`);
  return {
    apply: no('apply'),
    construct: no('construct'),
    defineProperty: no('defineProperty'),
    deleteProperty: no('deleteProperty'),
    getOwnPropertyDescriptor: no('getOwnPropertyDescriptor'),
    getPrototypeOf: no('getPrototypeOf'),
    has: no('has'),
    isExtensible: no('isExtensible'),
    ownKeys: no('ownKeys'),
    preventExtensions: no('preventExtensions'),
    set: no('set'),
    setPrototypeOf: no('setPrototypeOf'),
  };
};

// A writer Statement's members: the state reads pass, the methods run on the raw Statement. Not here: `database`, and
// `iterate`, whose iterator holds the raw Statement in its own `statement` property.
const STATEMENT_STATE: readonly string[] = ['source', 'reader', 'readonly', 'busy'] as const;
const STATEMENT_METHODS: readonly string[] = [
  'run',
  'get',
  'all',
  'bind',
  'pluck',
  'expand',
  'raw',
  'safeIntegers',
  'columns',
] as const;

/** A prepared writer Statement behind a Proxy: it never hands out its connection, a method answering itself answers the Proxy. */
const guardStatement = (statement: Database.Statement): Database.Statement => {
  const guarded: Database.Statement = new Proxy(statement, {
    ...refusingTraps<Database.Statement>('statement '),
    get: (target, key) => {
      if (typeof key === 'symbol' || key === 'then') {
        return undefined;
      }
      if (STATEMENT_STATE.includes(key)) {
        const value: unknown = Reflect.get(target, key);
        return value;
      }
      if (!STATEMENT_METHODS.includes(key)) {
        throw new StatementRefused(
          `<statement member ${key}>`,
          `a writer statement does not forward ${key}`,
        );
      }
      const method: unknown = Reflect.get(target, key);
      if (typeof method !== 'function') {
        throw new StatementRefused(`<statement member ${key}>`, `${key} is not a method`);
      }
      return (...args: unknown[]): unknown => {
        const answer: unknown = Reflect.apply(method, target, args);
        return answer === target ? guarded : answer;
      };
    },
  });
  return guarded;
};

/**
 * S9 R2: the writer connection behind a Proxy. `prepare`, `exec` and `pragma` judge their text first (cached per text),
 * state reads and `close` pass, `then` and every symbol key answer undefined, any other member throws `StatementRefused`,
 * and so does every other trap. `prepare` answers a guarded Statement. better-sqlite3's native-handle symbol is a
 * non-configurable own property: reading it throws the Proxy invariant's TypeError instead of answering undefined.
 */
export const guardWriterDb = (
  db: Database.Database,
  list: readonly MutableTable[],
): Database.Database => {
  const check = createCheck(list);
  const guarded: Database.Database = new Proxy(db, {
    ...refusingTraps<Database.Database>(''),
    get: (target, key) => {
      if (typeof key === 'symbol' || key === 'then') {
        return undefined;
      }
      if (FORWARDED.includes(key)) {
        const value: unknown = Reflect.get(target, key);
        return value;
      }
      switch (key) {
        case 'prepare':
          return (sql: unknown) => guardStatement(target.prepare(check(sql)));
        case 'exec':
          return (sql: unknown) => {
            target.exec(check(sql));
            return guarded;
          };
        case 'pragma':
          return (source: unknown, options?: Database.PragmaOptions) => {
            if (typeof source !== 'string') {
              throw new StatementRefused(String(source), 'the PRAGMA source is not a string');
            }
            check(`PRAGMA ${source}`);
            return target.pragma(source, options);
          };
        case 'close':
          return () => {
            target.close();
            return guarded;
          };
        default:
          throw new StatementRefused(
            `<member ${key}>`,
            `the writer connection does not forward ${key}`,
          );
      }
    },
  });
  return guarded;
};
