// @layer module. S16 R48 (amended 23.12.2026), AC65: start-daemon.ps1 with stand-ins for the port's answer, the process list and the start: with no overlay open it starts nothing and says so, exit 3, unless settings.json keeps the daemon running or -Alone is given. S38 AC25: stop-daemon.ps1 asks only this checkout's daemon to stop. No process of the real daemon is asked or started.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadScaledMs, spawnTracked } from '../packages/config/testing/index.ts';

// A function wins over a cmdlet of its name in the script it calls: the port answers once the start ran.
const STAND_INS = [
  '$global:started = $false',
  "function global:Test-Path { param($LiteralPath) $LiteralPath -notlike '*Programs*' -or $global:installed }",
  "function global:Invoke-WebRequest { if (-not $global:started) { throw 'refused' }; [pscustomobject]@{ StatusCode = 200 } }",
  "function global:Start-Process { param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle) $global:started = $true; 'STARTED ' + ($ArgumentList -replace '^.*daemon.mjs', '') }",
  "$env:LOCALAPPDATA = 'C:\\Data'",
] as const;
const OWN = fileURLToPath(new URL('../.build/bin/electron/exile-workbench.exe', import.meta.url));
const processes = ({ open, exe = OWN }: Pick<Case, 'open' | 'exe'>): string => {
  const row = open ? `[pscustomobject]@{ Path = '${exe}' }` : '';
  return `function global:Get-Process { ${row} }`;
};

type Case = {
  readonly open: boolean;
  readonly args: string;
  readonly settings: string;
  readonly installed?: boolean;
  /** The open overlay's program, this checkout's when absent. */
  readonly exe?: string;
};

const CASES = {
  closed: { open: false, args: '', settings: '{}' },
  unset: { open: false, args: '', settings: '{"daemon":{"port":17860}}' },
  alone: { open: false, args: ' -Alone', settings: '{}' },
  open: { open: true, args: '', settings: 'not json' },
  keepRunning: { open: false, args: '', settings: '{"daemon":{"keepRunning":true}}' },
  installed: {
    open: false,
    args: '',
    settings: '{"daemon":{"keepRunning":true}}',
    installed: true,
  },
  installedAlone: { open: false, args: ' -Alone', settings: '{}', installed: true },
  foreign: {
    open: true,
    args: ' -Alone',
    settings: '{}',
    exe: 'C:\\Programs\\EW\\exile-workbench.exe',
  },
} as const satisfies Record<string, Case>;

type Ran = { readonly code: number | null; readonly out: readonly string[] };

const runScript = async (command: readonly string[]): Promise<Ran> => {
  const child = spawnTracked('pwsh', ['-NoProfile', '-Command', command.join('; ')], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  const code = await new Promise<number | null>((done, fail) => {
    child.once('error', fail);
    child.once('close', done);
  });
  return { code, out: out.join('').trim().split(/\r?\n/u) };
};

describe('start-daemon.ps1', () => {
  const script = fileURLToPath(new URL('live/start-daemon.ps1', import.meta.url));
  const ran = new Map<string, Ran>();

  const run = async (spec: Case): Promise<Ran> => {
    const { args, settings } = spec;
    const command = [
      ...STAND_INS,
      processes(spec),
      `$global:installed = $${String(spec.installed === true)}`,
      `function global:Get-Content { '${settings}' }`,
      `& '${script}'${args}`,
      'exit $LASTEXITCODE',
    ];
    return runScript(command);
  };

  beforeAll(async () => {
    await Promise.all(
      Object.entries(CASES).map(async ([name, spec]) => {
        ran.set(name, await run(spec));
      }),
    );
  }, loadScaledMs(30_000));

  it.each(['closed', 'unset'])(
    'with no overlay open it starts nothing, says so and exits 3: %s',
    (name) => {
      expect(ran.get(name)).toEqual({
        code: 3,
        out: [
          'up=False (not started: no overlay runs, the daemon starts and stops with it; -Alone starts one without)',
        ],
      });
    },
  );

  it.each([
    { name: 'installed', why: 'his installed copy starts its own daemon' },
    { name: 'foreign', why: 'the open Exile Workbench is another copy' },
  ])('S38 AC25: beside the installed copy it starts nothing: $name', ({ name, why }) => {
    expect(ran.get(name)?.code).toBe(3);
    expect(ran.get(name)?.out).toEqual([expect.stringContaining(why)]);
  });

  it.each(['alone', 'open', 'keepRunning', 'installedAlone'])(
    'it starts the daemon over the named folder: %s',
    (name) => {
      expect(ran.get(name)).toEqual({
        code: 0,
        out: ['STARTED " --data-dir "C:\\Data\\ExileWorkbench"', 'up=True'],
      });
    },
  );
});

describe('stop-daemon.ps1', () => {
  const script = fileURLToPath(new URL('live/stop-daemon.ps1', import.meta.url));
  const dist = fileURLToPath(new URL('../apps/daemon/dist/daemon.mjs', import.meta.url));

  let home = '';
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'ew-stop-daemon-'));
    mkdirSync(join(home, 'ExileWorkbench'));
    writeFileSync(join(home, 'ExileWorkbench', 'daemon-token'), 'a token');
  });
  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
  });

  // The port has one listener until it is asked to stop.
  const stop = async (command: string): Promise<Ran> =>
    runScript([
      '$global:listens = $true',
      'function global:Get-NetTCPConnection { if ($global:listens) { [pscustomobject]@{ OwningProcess = 4242 } } }',
      `function global:Get-CimInstance { [pscustomobject]@{ CommandLine = '${command}' } }`,
      'function global:Get-Process { }',
      `$env:LOCALAPPDATA = '${home}'`,
      "function global:Invoke-WebRequest { $global:listens = $false; 'ASKED' | Out-Host }",
      `& '${script}'`,
      'exit $LASTEXITCODE',
    ]);

  it('the installed copy on the port is named and left alone', async () => {
    const command = 'C:\\Programs\\EW\\current\\daemon\\daemon.mjs --data-dir C:\\Data';

    expect(await stop(command)).toEqual({
      code: 0,
      out: [`down=True (process 4242 on the port is not this checkout's, left alone: ${command})`],
    });
  });

  it("this checkout's own is asked to stop", async () => {
    expect(await stop(`node "${dist}" --data-dir C:\\Data`)).toEqual({
      code: 0,
      out: ['ASKED', 'down=True'],
    });
  });
});
