// @layer unit. S5 R4 / AC10: the migration lint refuses every non-additive statement and every table outside the table rules.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lintMigrations, type LintRule } from './migration-lint.ts';

const LINT_ROOT = fileURLToPath(new URL('../testing/fixtures/lint', import.meta.url));

const folder = (name: string): { module: string; dir: string } => ({
  module: name,
  dir: `${LINT_ROOT}/${name}`,
});

const RULE_CASES = [
  { folder: 'drop', file: '0001-drop.sql', rule: 'drop' },
  { folder: 'rename', file: '0001-rename.sql', rule: 'rename' },
  { folder: 'alter-drop', file: '0001-alter-drop.sql', rule: 'alter-drop' },
  {
    folder: 'not-null-without-default',
    file: '0001-not-null.sql',
    rule: 'not-null-without-default',
  },
  { folder: 'unique', file: '0001-unique.sql', rule: 'unique' },
  { folder: 'unique-index', file: '0001-unique-index.sql', rule: 'unique' },
  { folder: 'check', file: '0001-check.sql', rule: 'check' },
  { folder: 'references', file: '0001-references.sql', rule: 'references' },
  { folder: 'foreign-key', file: '0001-foreign-key.sql', rule: 'references' },
  { folder: 'not-strict', file: '0001-not-strict.sql', rule: 'not-strict' },
  { folder: 'no-primary-key', file: '0001-no-primary-key.sql', rule: 'no-primary-key' },
  { folder: 'virtual-table', file: '0001-virtual-table.sql', rule: 'virtual-table' },
  { folder: 'trigger', file: '0001-trigger.sql', rule: 'trigger' },
] as const satisfies readonly { folder: string; file: string; rule: LintRule }[];

describe('migration lint', () => {
  it('one fixture per rule (DROP, RENAME, ALTER TABLE DROP, NOT NULL without default, UNIQUE, CHECK, REFERENCES, non-STRICT table, table without primary key, virtual table, trigger) exits 1 naming the file and the rule', () => {
    for (const ruleCase of RULE_CASES) {
      const handed = folder(ruleCase.folder);
      expect(lintMigrations([handed]), ruleCase.folder).toEqual({
        exitCode: 1,
        findings: [{ file: `${handed.dir}/${ruleCase.file}`, rule: ruleCase.rule }],
      });
    }
  });

  it('exits 0 on additive STRICT tables with a primary key, either option order, and NOT NULL columns with a default', () => {
    expect(lintMigrations([folder('clean')])).toEqual({ exitCode: 0, findings: [] });
  });

  it('finds nothing in comments and string literals', () => {
    expect(lintMigrations([folder('comments-and-strings')])).toEqual({
      exitCode: 0,
      findings: [],
    });
  });

  it('exits 2 for a folder it cannot read and invents no finding for it', () => {
    const missing = folder('no-such-folder');
    const drop = folder('drop');
    expect(lintMigrations([missing, drop])).toEqual({
      exitCode: 2,
      findings: [{ file: `${drop.dir}/0001-drop.sql`, rule: 'drop' }],
    });
  });

  it('reports every handed folder in the order handed', () => {
    const result = lintMigrations([folder('clean'), folder('rename'), folder('check')]);
    expect(result.exitCode).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toEqual(['rename', 'check']);
  });
});
