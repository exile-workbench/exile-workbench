// @layer module. S16 R33, R49, AC51, AC64: start-overlay.ps1 over a planted repo whose build check, notice box and overlay exe are stubs: when a box is shown, what it says, that the rebuild's box is gone after, the exit code, and that an open overlay's build is left alone and a closing one is waited for. No window opens.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadScaledMs, spawnTracked } from '../packages/config/testing/index.ts';

// Stands for start-notice.ps1: leaves its text and pid, and the rebuild's box stays open as a real one does.
const NOTICE_STUB = `param([string]$Text)
[IO.File]::WriteAllText("$PSScriptRoot\\..\\box-$PID.tmp", $Text)
[IO.File]::Move("$PSScriptRoot\\..\\box-$PID.tmp", "$PSScriptRoot\\..\\box-$PID.txt")
if ($Text -like '*building*') { Start-Sleep -Seconds 120 }
`;

const say = (line: string): string => `console.log('start-overlay: ${line}');\n`;
const REBUILDING = say('rebuilding the daemon: built from a, the checkout is b (pnpm build)');
// The build ends once the box is there, or fails after 20 s: a box opened only after the build is no notice.
const AWAIT_BOX = `const { readdirSync } = await import('node:fs');
const shown = () => readdirSync('.').some((name) => /^box-.*txt$/.test(name));
for (let i = 0; i < 400 && !shown(); i += 1) { await new Promise((r) => setTimeout(r, 50)); }
if (!shown()) { process.exit(3); }
`;
const FAILED = 'the daemon rebuild failed after 3 s (exit code 1): not starting a stale build';

type Case = {
  readonly check: string;
  readonly notice: boolean;
  readonly exe: boolean;
  readonly standIns?: readonly string[];
};

// Stand-ins for the process list: a function wins over a cmdlet of its name in the script it calls.
const OVERLAY =
  "[pscustomobject]@{ Path = $global:exe; ExecutablePath = $global:exe; CommandLine = 'exile-workbench.exe --type=renderer' }";
const NO_WINDOW = 'function global:Get-CimInstance { }';
const OPEN = [
  `function global:Get-Process { ${OVERLAY} }`,
  `function global:Get-CimInstance { ${OVERLAY} }`,
] as const;
// Its main process ends at the third look, and leaves the file the check asks for.
const CLOSING = [
  '$global:looks = 0',
  `function global:Get-Process { $global:looks += 1; if ($global:looks -lt 3) { ${OVERLAY} } else { [IO.File]::WriteAllText('ended.txt', '') } }`,
  NO_WINDOW,
] as const;
const ENDED = `const { existsSync } = await import('node:fs');
if (!existsSync('ended.txt')) { process.exitCode = 1; }
`;
// The installed copy: another exe with the install's marker beside it.
const INSTALLED = [
  `$installed = Join-Path $PWD.Path 'copy\\exile-workbench.exe'`,
  'New-Item -ItemType Directory -Path (Split-Path $installed) | Out-Null',
  "[IO.File]::WriteAllText((Join-Path (Split-Path $installed) 'ew-install.json'), '{}')",
  'function global:Get-Process { [pscustomobject]@{ Path = $installed } }',
] as const;
// It never ends: each look at the clock is a minute later.
const STUCK = [
  `function global:Get-Process { ${OVERLAY} }`,
  NO_WINDOW,
  '$global:clock = [datetime]::new(2026, 1, 1)',
  'function global:Get-Date { $global:clock = $global:clock.AddMinutes(1); $global:clock }',
] as const;

const CASES = {
  fresh: { check: say('note: the daemon is from a'), notice: true, exe: true },
  rebuilt: {
    check: `${REBUILDING}${AWAIT_BOX}${say('rebuilt the daemon in 1 s')}`,
    notice: true,
    exe: true,
  },
  refused: { check: `${say(FAILED)}process.exitCode = 1;\n`, notice: true, exe: true },
  crashed: { check: "throw new Error('no such module');\n", notice: true, exe: true },
  noExe: { check: '', notice: true, exe: false },
  terminal: { check: `${say(FAILED)}process.exitCode = 1;\n`, notice: false, exe: true },
  open: {
    check: `${say(FAILED)}process.exitCode = 1;\n`,
    notice: true,
    exe: true,
    standIns: OPEN,
  },
  closing: { check: ENDED, notice: true, exe: true, standIns: CLOSING },
  stuck: { check: '', notice: true, exe: true, standIns: STUCK },
  installed: { check: '', notice: true, exe: true, standIns: INSTALLED },
} as const satisfies Record<string, Case>;

type Ran = {
  readonly code: number | null;
  readonly boxes: readonly { readonly pid: number; readonly text: string }[];
};

/** where.exe made a windowed program (PE subsystem 2): started with a folder it ends at once, without a console window. */
const quietExe = (): Uint8Array => {
  const exe = readFileSync(join('C:', 'Windows', 'System32', 'where.exe'));
  exe.writeUInt16LE(2, exe.readUInt32LE(0x3c) + 0x5c);
  return exe;
};

const plant = (root: string, spec: Case): void => {
  const files: Record<string, string | Uint8Array> = {
    'scripts/start-overlay.ps1': readFileSync(new URL('start-overlay.ps1', import.meta.url)),
    'scripts/start-notice.ps1': NOTICE_STUB,
    'apps/overlay/build/start-check.mjs': spec.check,
    '.build/vendor/apt/main/dist/main.js': '',
    ...(spec.exe ? { '.build/bin/electron/exile-workbench.exe': quietExe() } : {}),
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
};

const run = async (root: string, spec: Case): Promise<Ran> => {
  plant(root, spec);
  const script = join(root, 'scripts', 'start-overlay.ps1');
  const command = [
    `$global:exe = '${join(root, '.build', 'bin', 'electron', 'exile-workbench.exe')}'`,
    '[Environment]::CurrentDirectory = $PWD.Path',
    // The user's own copy may be open: no case reads the PC's processes.
    ...(spec.standIns ?? ['function global:Get-Process { }']),
    `& '${script}'${spec.notice ? ' -Notice' : ''}`,
    'exit $LASTEXITCODE',
  ];
  const child = spawnTracked('pwsh', ['-NoProfile', '-Command', command.join('; ')], {
    cwd: root,
    stdio: 'ignore',
  });
  const code = await new Promise<number | null>((done, fail) => {
    child.once('error', fail);
    child.once('close', done);
  });
  const boxes = readdirSync(root).flatMap((name) => {
    const pid = /^box-(\d+)\.txt$/u.exec(name)?.[1];
    return pid === undefined
      ? []
      : [{ pid: Number(pid), text: readFileSync(join(root, name), 'utf8') }];
  });
  return { code, boxes };
};

describe('start-overlay.ps1', () => {
  const planted = mkdtempSync(join(tmpdir(), 'ew-start-'));
  const ran = new Map<string, Ran>();

  beforeAll(async () => {
    await Promise.all(
      Object.entries(CASES).map(async ([name, spec]) => {
        ran.set(name, await run(join(planted, name), spec));
      }),
    );
  }, loadScaledMs(45_000));
  afterAll(() => {
    rmSync(planted, { recursive: true, force: true });
  });

  it('fresh builds start with no box', () => {
    expect(ran.get('fresh')).toEqual({ code: 0, boxes: [] });
  });

  it('a rebuild shows one box naming why while it runs, gone once the overlay is started', () => {
    const { code, boxes } = ran.get('rebuilt') ?? { code: null, boxes: [] };

    expect(code).toBe(0);
    expect(boxes.map((box) => box.text)).toEqual([
      expect.stringContaining('rebuilding the daemon: built from a, the checkout is b'),
    ]);
    // Signal 0 only asks whether the process is there.
    expect(() => process.kill(boxes[0]?.pid ?? process.pid, 0)).toThrow('ESRCH');
  });

  it.each([
    { what: 'a failed rebuild', name: 'refused', code: 1, why: FAILED },
    { what: 'a check that crashes', name: 'crashed', code: 1, why: 'answered 1: it said nothing' },
    { what: 'a missing exe', name: 'noExe', code: 2, why: 'exile-workbench.exe is missing' },
  ])('$what shows a box with the reason and keeps the exit code', ({ name, code, why }) => {
    expect(ran.get(name)?.code).toBe(code);
    expect(ran.get(name)?.boxes.map((box) => box.text)).toEqual([expect.stringContaining(why)]);
  });

  it('an overlay that is open is left alone: nothing is checked or built, a box says it is open', () => {
    const { code, boxes } = ran.get('open') ?? { code: null, boxes: [] };

    expect([code, boxes.map((box) => box.text)]).toEqual([0, ['Exile Workbench is already open.']]);
  });

  it('an overlay that is still closing is waited for before anything is checked', () => {
    expect(ran.get('closing')).toEqual({ code: 0, boxes: [] });
  });

  it('an overlay that never ends its closing refuses the start in words that say what to do', () => {
    const { code, boxes } = ran.get('stuck') ?? { code: null, boxes: [] };

    expect([code, boxes.map((box) => box.text)]).toEqual([
      1,
      [
        expect.stringContaining(
          'the last Exile Workbench is still closing. Fix: open Task Manager',
        ),
      ],
    ]);
  });

  it('S38 AC25: the installed copy that is open refuses this one, and the box says to quit it', () => {
    const { code, boxes } = ran.get('installed') ?? { code: null, boxes: [] };

    expect([code, boxes.map((box) => box.text)]).toEqual([
      1,
      [expect.stringContaining('the installed Exile Workbench is open')],
    ]);
  });

  it('without -Notice a refusal shows no box', () => {
    expect(ran.get('terminal')).toEqual({ code: 1, boxes: [] });
  });
});
