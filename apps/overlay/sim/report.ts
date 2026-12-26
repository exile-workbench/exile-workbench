// The simulator's report: named checks, each tied to the brief's paths (1 attach and show, 2 hotkey, 3 copy,
// 4 auto-copy, 5 old overlay, 6 native addons), and the per-path verdict over a set of reports.
import { z } from 'zod';
import type { Spawn } from './fake-game-client.ts';
import type { Env } from './isolation.ts';

/** A report.json as written by runScenario, read back by the sandbox launcher. */
export const ReportSchema = z.object({
  scenario: z.string(),
  desktop: z.boolean(),
  proves: z.array(z.number()),
  verdict: z.enum(['pass', 'fail', 'refused', 'did-not-run']),
  reason: z.string(),
  checks: z.array(
    z.object({
      name: z.string(),
      paths: z.array(z.number()),
      pass: z.boolean(),
      detail: z.string(),
    }),
  ),
  evidence: z.array(z.string()),
});

export type Check = {
  readonly name: string;
  readonly paths: readonly number[];
  readonly pass: boolean;
  readonly detail: string;
};

export type Verdict = 'pass' | 'fail' | 'refused' | 'did-not-run';

export type Report = {
  readonly scenario: string;
  readonly desktop: boolean;
  readonly proves: readonly number[];
  /** pass = every check passed, fail = one did not, refused or did-not-run = no check ran (exit 2). */
  readonly verdict: Verdict;
  readonly reason: string;
  readonly checks: readonly Check[];
  readonly evidence: readonly string[];
};

export type SimDeps = {
  readonly repo: string;
  /** The folder this run writes its report and evidence to. */
  readonly out: string;
  readonly spawn: Spawn;
  readonly env: Env;
};

export const check = (
  name: string,
  paths: readonly number[],
  outcome: { readonly pass: boolean; readonly detail: string },
): Check => ({ name, paths, ...outcome });

export const PATHS = {
  1: 'the overlay attaches to the game window and becomes visible',
  2: 'the price hotkey through the OS (globalShortcut, uiohook-napi)',
  3: 'the copy path: APT presses Ctrl+C at the game, reads the clipboard',
  4: 'the panel auto-copy through set-clipboard',
  5: 'the old-overlay notice and hotkey block',
  6: 'Electron 42 native addons load and work',
} as const satisfies Readonly<Record<number, string>>;

export type PathVerdict = { readonly path: number; readonly proven: boolean; readonly why: string };

const notRunReason = (r: Report): string => `${r.scenario} ${r.verdict} (${r.reason})`;
const failedReason = (c: Check): string => `${c.name} (${c.detail})`;

const checksOf = (reports: readonly Report[], path: number): readonly Check[] =>
  reports.flatMap((r) => r.checks.filter((c) => c.paths.includes(path)));

const hostPart = (reports: readonly Report[], path: number): string => {
  const host = checksOf(
    reports.filter((r) => !r.desktop),
    path,
  );
  const passed = host.filter((c) => c.pass).length;
  return host.length === 0
    ? ''
    : `; host part ${String(passed)}/${String(host.length)} checks passed`;
};

const whyOf = (path: number, reports: readonly Report[]): string => {
  const desktop = reports.filter((r) => r.desktop);
  const checks = checksOf(desktop, path);
  const failed = checks.filter((c) => !c.pass);
  if (checks.length === 0) {
    const notRun = desktop.filter((r) => r.proves.includes(path)).map(notRunReason);
    return `no desktop check ran: ${notRun.length === 0 ? 'no desktop scenario' : notRun.join('; ')}${hostPart(reports, path)}`;
  }
  return failed.length === 0
    ? `${String(checks.length)} desktop checks passed${hostPart(reports, path)}`
    : `failed: ${failed.map(failedReason).join('; ')}${hostPart(reports, path)}`;
};

/**
 * PROVEN = at least one desktop check of the path ran (the whole overlay in the isolated desktop) and every one passed.
 * Host checks prove a part only (the fake game's answer, the process-list detection): they never make a path PROVEN.
 */
export const pathVerdicts = (reports: readonly Report[]): readonly PathVerdict[] =>
  Object.keys(PATHS)
    .map(Number)
    .map((path) => {
      const checks = checksOf(
        reports.filter((r) => r.desktop),
        path,
      );
      const proven = checks.length > 0 && checks.every((c) => c.pass);
      return { path, proven, why: whyOf(path, reports) };
    });

export const pathTitle = (path: number): string =>
  Object.entries(PATHS).find(([key]) => Number(key) === path)?.[1] ?? '';
