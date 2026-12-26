// The overlay simulator's runner: one scenario (scenarios.ts) in, `<out>/report.json` with named checks and evidence out.
// A desktop scenario outside the isolated desktop is refused before any process starts (isolation.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDesktop, type DesktopPaths, type DesktopRun } from './desktop-scenario.ts';
import { runCopyAnswer, runOldOverlayDetect } from './host-scenarios.ts';
import { isIsolated, ISOLATION_REFUSAL } from './isolation.ts';
import type { Check, Report, SimDeps } from './report.ts';
import type { Scenario } from './scenarios.ts';

const pathsOf = (repo: string): DesktopPaths => ({
  electron: join(repo, 'apps', 'overlay', 'node_modules', 'electron', 'dist', 'electron.exe'),
  mainJs: join(repo, '.build', 'vendor', 'apt', 'main', 'dist', 'main.js'),
  answers: join(repo, 'packages', 'contracts', 'fixtures', 'price', 'page-price-item-poe2.json'),
});

const runChecks = async (run: DesktopRun): Promise<Check[]> => {
  switch (run.s.kind) {
    case 'copy-answer':
      return runCopyAnswer(run.deps, run.paths.electron, run.item);
    case 'old-overlay-detect':
      return runOldOverlayDetect(run.deps);
    case 'overlay-price':
    case 'overlay-old-overlay':
      return runDesktop(run);
  }
};

/** Runs one scenario and writes `<out>/report.json`. Never throws: a broken run is a `did-not-run` report. */
export const runScenario = async (s: Scenario, deps: SimDeps): Promise<Report> => {
  const base = { scenario: s.name, desktop: s.desktop, proves: s.proves };
  const finish = (r: Report): Report => {
    mkdirSync(deps.out, { recursive: true });
    writeFileSync(join(deps.out, 'report.json'), `${JSON.stringify(r, null, 2)}\n`);
    return r;
  };
  if (s.desktop && !isIsolated(deps.env)) {
    return finish({
      ...base,
      verdict: 'refused',
      reason: ISOLATION_REFUSAL,
      checks: [],
      evidence: [],
    });
  }
  const p = pathsOf(deps.repo);
  const missing = [p.electron, ...(s.desktop ? [p.mainJs] : [])].filter((f) => !existsSync(f));
  if (missing.length > 0) {
    const reason = `missing ${missing.join(', ')}: run node apps/overlay/build/build-overlay.mjs`;
    return finish({ ...base, verdict: 'did-not-run', reason, checks: [], evidence: [] });
  }
  mkdirSync(deps.out, { recursive: true });
  const evidence: string[] = [];
  try {
    const item = readFileSync(join(deps.repo, s.item), 'utf8');
    const checks = await runChecks({ s, deps, paths: p, item, evidence });
    const failed = checks.filter((c) => !c.pass).map((c) => c.name);
    const reason = failed.length === 0 ? 'every check passed' : `failed: ${failed.join('; ')}`;
    return finish({
      ...base,
      verdict: failed.length === 0 ? 'pass' : 'fail',
      reason,
      checks,
      evidence,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return finish({ ...base, verdict: 'did-not-run', reason, checks: [], evidence });
  }
};
