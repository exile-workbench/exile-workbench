// @layer e2e. The overlay simulator. Always: the isolation guard and the Windows Sandbox config. With EW_SIM=1: the host scenarios (hidden window, real tasklist, no key sent). With EW_SIM=1 and EW_SIM_ISOLATED=1, inside the sandbox only: price-hold end to end.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { isIsolated, ISOLATION_REFUSAL, SANDBOX_USER } from './isolation.ts';
import { pathVerdicts, type Report } from './report.ts';
import { logonScript, SANDBOX_OUT, SANDBOX_REPO, wsbConfig } from './sandbox.ts';
import { scenarioNamed, type Scenario } from './scenarios.ts';
import { runScenario } from './simulator.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
// eslint-disable-next-line no-restricted-properties -- the opt-in flags of the desktop-input tests, read once
const env = process.env;
const SIM = env['EW_SIM'] === '1';
const ISOLATED = SIM && isIsolated(env);
const HOST_MS = 60_000;
const DESKTOP_MS = 180_000;

const named = (name: string): Scenario => {
  const found = scenarioNamed(name);
  if (found === undefined) {
    throw new Error(`no scenario ${name}`);
  }
  return found;
};

const failedChecks = (report: Report): readonly string[] =>
  report.checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`);

describe('overlay simulator', () => {
  const outs: string[] = [];
  const outDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-sim-test-'));
    outs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of outs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a desktop scenario outside the isolated desktop is refused before any process starts', async () => {
    let started = 0;
    const report = await runScenario(named('price-hold'), {
      repo,
      out: outDir(),
      spawn: () => {
        started += 1;
        throw new Error('nothing may start');
      },
      env: {},
    });
    expect(report.verdict).toBe('refused');
    expect(report.reason).toBe(ISOLATION_REFUSAL);
    expect(started).toBe(0);
    expect(pathVerdicts([report]).filter((v) => v.proven)).toEqual([]);
  });

  it('isolation needs both the flag and the sandbox user: the flag set on the host by accident still refuses', () => {
    expect(isIsolated({ EW_SIM_ISOLATED: '1' }, 'player')).toBe(false);
    expect(isIsolated({}, SANDBOX_USER)).toBe(false);
    expect(isIsolated({ EW_SIM_ISOLATED: 'true' }, SANDBOX_USER)).toBe(false);
    expect(isIsolated({ EW_SIM_ISOLATED: '1' }, SANDBOX_USER)).toBe(true);
  });

  it('a passing host check never makes its path PROVEN, a passing desktop check does', () => {
    const passed = { name: 'c', paths: [3], pass: true, detail: '' };
    const host: Report = {
      scenario: 'copy-answer',
      desktop: false,
      proves: [3],
      verdict: 'pass',
      reason: '',
      checks: [passed],
      evidence: [],
    };
    const hostOnly = pathVerdicts([host]).find((v) => v.path === 3);
    expect(hostOnly?.proven).toBe(false);
    expect(hostOnly?.why).toContain('host part 1/1 checks passed');
    const desktop: Report = { ...host, scenario: 'price-hold', desktop: true };
    expect(pathVerdicts([host, desktop]).find((v) => v.path === 3)?.proven).toBe(true);
  });

  it('the sandbox config maps the repo read-only and the output read-write, and the logon script sets the flag and writes the exit file', () => {
    const wsb = wsbConfig({ repo: 'D:\\src\\a&b', out: 'D:\\out' });
    expect(wsb).toContain(
      `<HostFolder>D:\\src\\a&amp;b</HostFolder>\r\n      <SandboxFolder>${SANDBOX_REPO}</SandboxFolder>\r\n      <ReadOnly>true</ReadOnly>`,
    );
    expect(wsb).toContain(
      `<HostFolder>D:\\out</HostFolder>\r\n      <SandboxFolder>${SANDBOX_OUT}</SandboxFolder>\r\n      <ReadOnly>false</ReadOnly>`,
    );
    expect(wsb).toContain('<ClipboardRedirection>Disable</ClipboardRedirection>');
    expect(wsb).toContain('<Networking>Disable</Networking>');
    const logon = logonScript().split('\r\n');
    expect(logon.slice(0, 2)).toEqual(['@echo off', 'set EW_SIM_ISOLATED=1']);
    expect(logon[2]).toContain(`${SANDBOX_REPO}\\tools\\node\\node.exe`);
    expect(logon[3]).toBe(`echo %ERRORLEVEL%> ${SANDBOX_OUT}\\exit-code.txt`);
  });

  it.skipIf(!SIM)(
    'host (EW_SIM=1): the hidden fake game answers Ctrl+C with the item, and the old-overlay check sees a dummy "APT Plus.exe"',
    async () => {
      for (const name of ['copy-answer', 'old-overlay-detect']) {
        const report = await runScenario(named(name), {
          repo,
          out: outDir(),
          spawn: spawnTracked,
          env: { ...env, EW_SIM_ISOLATED: '0' },
        });
        expect(failedChecks(report)).toEqual([]);
        expect(report.verdict, report.reason).toBe('pass');
      }
    },
    HOST_MS,
  );

  it.skipIf(!ISOLATED)(
    'desktop (EW_SIM=1, EW_SIM_ISOLATED=1, Windows Sandbox only): Ctrl+D over the fake game prices ring-rare.txt end to end',
    async () => {
      const report = await runScenario(named('price-hold'), {
        repo,
        out: outDir(),
        spawn: spawnTracked,
        env,
      });
      expect(failedChecks(report)).toEqual([]);
      expect(report.verdict, report.reason).toBe('pass');
    },
    DESKTOP_MS,
  );
});
