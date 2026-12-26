// TS-TOOL-2 and TS-TOOL-3: the Enforcer column of docs/standard read as data, checked against the tsconfig bases, depcruise.cjs, knip.json and the resolved ESLint config.
// eslint-disable-next-line no-restricted-imports -- the standard's markdown and the config files on disk are the subject of this check
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { byCodeUnit } from './by-code-unit.ts';

export type Row = {
  readonly id: string;
  readonly kind: 'tsc' | 'eslint' | 'depcruise' | 'knip';
  readonly name: string;
  readonly setting: string;
};

const TOKEN = /`(tsc|eslint|depcruise):([^`]+)`/gu;
const SAMPLES = [
  'apps/daemon/src/sample.ts',
  'apps/daemon/src/sample.test.ts',
  'apps/daemon/hub/src/Sample.vue',
] as const;

// Parsed JSON, a required CJS module and an ESLint config are `any` at the edge: these two helpers hand them on as `unknown`.
export const entriesOf = (value: unknown): readonly (readonly [string, unknown])[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).map(([key, entry]): [string, unknown] => [key, entry])
    : [];
export const fieldOf = (value: unknown, key: string): unknown =>
  entriesOf(value).find(([k]) => k === key)?.[1];
export const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const kindOf = (text: string | undefined): Row['kind'] | undefined => {
  if (text === 'tsc' || text === 'eslint' || text === 'depcruise') {
    return text;
  }
  return undefined;
};

/** Every rule row of docs/standard/*.md (README excluded) with a tsc, eslint, depcruise or knip enforcer. */
export const readRows = (root: string): readonly Row[] => {
  const dir = join(root, 'docs/standard');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort(byCodeUnit)
    .flatMap((name) => readFileSync(join(dir, name), 'utf8').split(/\r?\n/u))
    .flatMap((line) => {
      const cells = line.split(/(?<!\\)\|/u);
      const id = cells[1]?.trim() ?? '';
      const enforcer = cells[4]?.trim() ?? '';
      const setting = cells[5]?.trim() ?? '';
      if (cells.length !== 7 || !/^TS-[A-Z]+-\d+$/u.test(id)) {
        return [];
      }
      const tokens = [...enforcer.matchAll(TOKEN)].flatMap((m): Row[] => {
        const kind = kindOf(m[1]);
        return kind === undefined ? [] : [{ id, kind, name: m[2] ?? '', setting }];
      });
      return enforcer === '`knip`' ? [{ id, kind: 'knip', name: 'knip', setting }] : tokens;
    });
};

const readJsonc = (file: string): unknown =>
  ts.readConfigFile(file, (f) => ts.sys.readFile(f)).config;

// Every `key: value` of a compilerOptions or vueCompilerOptions block in the tsconfig bases, by key.
const tsOptions = (root: string): ReadonlyMap<string, readonly unknown[]> => {
  const dir = join(root, 'packages/config/tsconfig');
  const pairs = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      const blocks = entriesOf(readJsonc(join(dir, name))).filter(([key]) =>
        /CompilerOptions$|^compilerOptions$/u.test(key),
      );
      return blocks.flatMap(([, block]) => entriesOf(block));
    });
  return new Map(
    [...new Set(pairs.map(([key]) => key))].map((key) => [
      key,
      pairs.filter(([k]) => k === key).map(([, value]) => value),
    ]),
  );
};

const tscProblem = (
  row: Row,
  options: ReadonlyMap<string, readonly unknown[]>,
): string | undefined => {
  const throughStrict = /through `strict`/u.test(row.setting);
  const values = options.get(throughStrict ? 'strict' : row.name) ?? [];
  const wantsTrue = throughStrict || row.setting.startsWith('`true`') || row.name === 'strict';
  if (values.length === 0) {
    return `${row.id}: tsc ${row.name} is set in no tsconfig base`;
  }
  return wantsTrue && !values.includes(true)
    ? `${row.id}: tsc ${row.name} is not true in any tsconfig base`
    : undefined;
};

const depcruiseProblem = (
  row: Row,
  rules: readonly { name: string; severity: string | undefined }[],
): string | undefined => {
  const rule = rules.find((r) => r.name === row.name);
  if (rule === undefined) {
    return `${row.id}: depcruise rule ${row.name} is not in depcruise.cjs`;
  }
  return rule.severity === 'error'
    ? undefined
    : `${row.id}: depcruise rule ${row.name} is not at error`;
};

const knipProblem = (row: Row, config: Record<string, unknown>): string | undefined => {
  const names = [...row.setting.matchAll(/`(?:rules\.)?(\w+)`/gu)].flatMap((m) =>
    m[1] === undefined ? [] : [m[1]],
  );
  const problems = names.flatMap((name) => {
    const rule = fieldOf(config['rules'], name);
    if (rule !== undefined) {
      return rule === 'error' ? [] : [`${row.id}: knip rules.${name} is not at error`];
    }
    return config[name] === true
      ? []
      : [`${row.id}: knip ${name} is neither a rule at error nor true`];
  });
  return problems[0];
};

// The severity of a rule in a resolved ESLint config: 2 for error, either as a number or a name.
const atError = (entry: unknown): boolean => {
  const level: unknown = Array.isArray(entry) ? entry[0] : entry;
  return level === 2 || level === 'error';
};

const eslintErrors = async (root: string): Promise<ReadonlySet<string>> => {
  const eslint = new ESLint({ cwd: root });
  const configs = await Promise.all(
    SAMPLES.map(
      async (file): Promise<unknown> => await eslint.calculateConfigForFile(join(root, file)),
    ),
  );
  const enabled = configs.flatMap((config) =>
    entriesOf(fieldOf(config, 'rules'))
      .filter(([, entry]) => atError(entry))
      .map(([name]) => name),
  );
  return new Set(enabled);
};

const linterOptionProblem = async (root: string, row: Row): Promise<string | undefined> => {
  const config: unknown = await new ESLint({ cwd: root }).calculateConfigForFile(
    join(root, SAMPLES[0]),
  );
  const value = fieldOf(fieldOf(config, 'linterOptions'), 'reportUnusedDisableDirectives');
  return atError(value)
    ? undefined
    : `${row.id}: linterOptions.reportUnusedDisableDirectives is not error`;
};

/** TS-TOOL-3: every row of the standard whose rule, flag, forbidden rule or knip key the config does not carry as stated. */
export const configProblems = async (root: string): Promise<readonly string[]> => {
  const rows = readRows(root);
  const options = tsOptions(root);
  const depcruise: unknown = createRequire(import.meta.url)(
    join(root, 'packages/config/depcruise.cjs'),
  );
  const forbidden = fieldOf(depcruise, 'forbidden');
  const rules = (Array.isArray(forbidden) ? forbidden : []).flatMap((rule: unknown) =>
    typeof rule === 'object' && rule !== null && 'name' in rule && typeof rule.name === 'string'
      ? [
          {
            name: rule.name,
            severity:
              'severity' in rule && typeof rule.severity === 'string' ? rule.severity : undefined,
          },
        ]
      : [],
  );
  const knipJson: unknown = readJsonc(join(root, 'packages/config/knip.json'));
  const knip = Object.fromEntries(entriesOf(knipJson));
  const errors = await eslintErrors(root);
  const linter = rows.filter((r) => r.name === 'linterOptions.reportUnusedDisableDirectives');
  const linterProblems = await Promise.all(
    linter.map(async (row) => await linterOptionProblem(root, row)),
  );
  const problems = rows.flatMap((row) => {
    switch (row.kind) {
      case 'tsc': {
        return [tscProblem(row, options)];
      }
      case 'depcruise': {
        return [depcruiseProblem(row, rules)];
      }
      case 'knip': {
        return [knipProblem(row, knip)];
      }
      case 'eslint': {
        return [
          row.name.startsWith('linterOptions.') || errors.has(row.name)
            ? undefined
            : `${row.id}: eslint ${row.name} is not at error for a daemon, test or vue file`,
        ];
      }
    }
  });
  return [...problems, ...linterProblems].filter((p) => p !== undefined);
};
