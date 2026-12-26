// @layer unit. S11 R26, AC27: the README holds the runbook in its order and the meaning of each exit code.
// S36 AC14 (R13): the PoE1 runbook's steps in order, the starts-nothing line and the meaning of exit 0, 1 and 2.
import { describe, expect, it } from 'vitest';

// Vite's static glob: the README arrives as a module import, so the test needs no fs import (repo lint).
declare global {
  // lift-verified 2026-11-01 consistent-type-definitions fires without it
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- ImportMeta merges only through an interface
  interface ImportMeta {
    glob: (
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ) => Record<string, string>;
  }
}

const readme = (): string =>
  Object.values(
    import.meta.glob(['../README.md'], { query: '?raw', import: 'default', eager: true }),
  )[0] ?? '';

const RUNBOOK = [
  'Close the game',
  'Stop the old service',
  'Stop the daemon',
  '--census',
  'prereg-s11-export-pg.md',
  'Run the export',
  'daemon --rebuild liquidity',
  'daemon --rebuild verify',
  'Start the daemon',
  'Re-run the export at each decommission',
  "wait until the export's UTC day has closed and one backup has copied every",
] as const;

describe('runbook', () => {
  it('the README names the game closed, the old service stopped, the daemon stopped, --census, the pre-registration file, the export, daemon --rebuild liquidity, daemon --rebuild verify, the daemon started, the re-run at each decommission and the wait for the closed UTC day and one backup copying every export-pg day before a decommission in that order, and the meaning of exit 0, 1 and 2 with pg.busy among exit 2', () => {
    const text = readme();
    const runbook = text.slice(text.indexOf('## Runbook'), text.indexOf('## Commands'));
    const at = RUNBOOK.map((phrase) => runbook.indexOf(phrase));
    expect(at.filter((i) => i < 0)).toEqual([]);
    expect(at).toEqual(at.toSorted((a, b) => a - b));

    const exits = text.slice(text.indexOf('## Exit codes'));
    const row = (code: number): string =>
      exits
        .split('\n')
        .find((line) => new RegExp(`^\\|\\s*${String(code)}\\s*\\|`, 'u').test(line)) ?? '';
    expect(row(0)).toContain('ok');
    expect(row(1)).toContain('differs');
    expect(row(2)).toContain('`pg.busy`');
  });
});

const POE1_RUNBOOK = [
  'Close the game',
  'The old service is dead and must not be running',
  'Start only the old PostgreSQL container',
  'Stop the daemon',
  '--game poe1 --census',
  'prereg-s36-export-pg-poe1.md',
  'Run the export with `--game poe1`',
  'daemon --rebuild liquidity --game poe1',
  'daemon --rebuild builds --game poe1',
  'daemon --rebuild verify --game poe1',
  'Start the daemon',
  "wait until the export's UTC day has closed and one backup has copied every",
] as const;

/** The section from its heading to the next `## ` heading. */
const sectionOf = (text: string, heading: string): string => {
  const from = text.indexOf(heading);
  if (from < 0) {
    return '';
  }
  const end = text.indexOf('\n## ', from + heading.length);
  return text.slice(from, end < 0 ? text.length : end);
};

/** The Exit codes table's row of `code`, '' when absent. */
const exitRow = (lines: readonly string[], code: number): string =>
  lines.find((line) => line.startsWith(`| ${String(code)} `)) ?? '';

describe('PoE1 runbook', () => {
  it('the README names R13s steps in order (the game closed, the old service not running, only the old PostgreSQL started, the daemon stopped, --game poe1 --census, the pre-registration filled, the export, --rebuild liquidity, --rebuild builds and --rebuild verify for poe1, the daemon started, the backup wait), the starts-nothing line, the meaning of exit 0, 1 and 2, and no account name', () => {
    const text = readme();
    const runbook = sectionOf(text, '## PoE1 runbook');
    const at = POE1_RUNBOOK.map((phrase) => runbook.indexOf(phrase));
    expect(POE1_RUNBOOK.filter((_, i) => (at[i] ?? -1) < 0)).toEqual([]);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    expect(runbook).toContain('The tool starts nothing');
    // PostgreSQL down reads as S11 R1's connect failure, exit 2.
    expect(runbook).toMatch(/PostgreSQL[^.]*not running[^.]*exits? 2[^.]*`pg\.connect`/u);

    const exits = sectionOf(text, '## Exit codes').split('\n');
    expect(exitRow(exits, 0)).toContain('ok');
    expect(exitRow(exits, 1)).toContain('differs');
    expect(exitRow(exits, 2)).toContain('`pg.wrong-game`');
    expect(exitRow(exits, 2)).toContain('`pg.connect`');

    // No account tag (Name#1234) and no path into the nested repo.
    expect(text).not.toMatch(/\w#\d{4}\b/u);
    expect(text).not.toMatch(/private[\\/]/u);
  });
});
