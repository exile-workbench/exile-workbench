// The host scenarios: no window shown, no focus taken, no key sent, the system clipboard untouched and no process named
// like a real overlay, so they also run on the user's machine.
import type { Result } from '@exile-workbench/contracts';
import { createClock } from '../src/adapters/clock.ts';
import { guardOldOverlay, OLD_OVERLAY_NOTICE, systemProcesses } from '../src/main/old-overlay.ts';
import { startFakeGame, type Bounds } from './fake-game-client.ts';
import { HOST_DUMMY_IMAGE, killTree, OLD_OVERLAY_IMAGE, startDummy } from './processes.ts';
import { check, type Check, type SimDeps } from './report.ts';

export const GAME_TITLE = 'Path of Exile 2';
export const GAME_BOUNDS = { x: 120, y: 80, width: 1280, height: 800 } as const satisfies Bounds;

/** The hidden fake game answers Ctrl+C sent into its own page onto its in-memory board (hidden = no system clipboard). */
export const runCopyAnswer = async (
  deps: SimDeps,
  electron: string,
  item: string,
): Promise<Check[]> => {
  const game = await startFakeGame({
    spawn: deps.spawn,
    electron,
    title: GAME_TITLE,
    itemText: item,
    bounds: GAME_BOUNDS,
    hidden: true,
    env: deps.env,
  });
  try {
    await game.command('set-clip', { text: 'ew-sim copy-answer before' });
    await game.command('self-copy');
    const after = await game.clipboard();
    const copies = game.events.filter((e) => e.event === 'copy').length;
    const title = String((await game.command('state'))['title']);
    return [
      check('the fake window carries the game title', [3], {
        pass: title === GAME_TITLE,
        detail: title,
      }),
      check('Ctrl+C reached the fake window once', [3], {
        pass: copies === 1,
        detail: `${String(copies)} copy events`,
      }),
      check("the fake game's board holds the item text", [3], {
        pass: after === item,
        detail: after.slice(0, 40),
      }),
    ];
  } finally {
    await game.stop();
  }
};

// tasklist /fo csv /nh: "image","pid",... per row.
const ROW = /^"([^"]*)","(\d+)"(.*)$/u;

/** The real process list with the dummy's row renamed to the old overlay's image, the one row the detector should match. */
const tasklistAs = (pid: number) => async (): Promise<Result<string, string>> => {
  const real = await systemProcesses();
  if (!real.ok) {
    return real;
  }
  const rows = real.value.split(/\r?\n/u).map((row) => {
    const m = ROW.exec(row.trim());
    return m?.[2] === String(pid) ? `"${OLD_OVERLAY_IMAGE}","${m[2]}"${m[3] ?? ''}` : row;
  });
  return { ok: true, value: rows.join('\r\n') };
};

const oldOverlayCheck = async (list: () => Promise<Result<string, string>>) => {
  const notices: string[] = [];
  const logs: string[] = [];
  let registered = false;
  const outcome = await guardOldOverlay({
    tasklist: list,
    registerHotkeys: () => {
      registered = true;
    },
    showNotice: (text) => notices.push(text),
    log: (line) => logs.push(line),
  });
  return { outcome, notices, logs, registered };
};

const listsDummy = async (pid: number): Promise<boolean> => {
  const real = await systemProcesses();
  return (
    real.ok &&
    real.value.split(/\r?\n/u).some((row) => {
      const m = ROW.exec(row.trim());
      return m?.[1] === HOST_DUMMY_IMAGE && m[2] === String(pid);
    })
  );
};

/**
 * guardOldOverlay over the real tasklist output with the host dummy's row renamed "APT Plus.exe" (an injected list, so no
 * process on the host carries that name), then the same list after the dummy ended (the control).
 */
export const runOldOverlayDetect = async (deps: SimDeps): Promise<Check[]> => {
  const clock = createClock();
  const dummy = startDummy(deps.spawn, HOST_DUMMY_IMAGE);
  const pid = dummy.child.pid ?? -1;
  let on: Awaited<ReturnType<typeof oldOverlayCheck>>;
  let listed: boolean;
  try {
    await clock.wait(500);
    listed = await listsDummy(pid);
    on = await oldOverlayCheck(tasklistAs(pid));
  } finally {
    killTree(dummy.child);
    await clock.wait(500);
    dummy.remove();
  }
  const off = await oldOverlayCheck(tasklistAs(pid));
  return [
    check('the real tasklist lists the running dummy', [5], {
      pass: listed,
      detail: `${HOST_DUMMY_IMAGE} pid ${String(pid)}`,
    }),
    check('with its row named "APT Plus.exe" the check answers old-overlay', [5], {
      pass: on.outcome === 'old-overlay',
      detail: on.outcome,
    }),
    check('the notice is the old-overlay notice', [5], {
      pass: on.notices[0] === OLD_OVERLAY_NOTICE,
      detail: on.notices.join(' | '),
    }),
    check('no hotkey registered while it runs', [5], {
      pass: !on.registered,
      detail: on.logs.join(' | '),
    }),
    check('control: once it ended the check answers hotkeys', [5], {
      pass: off.outcome === 'hotkeys' && off.registered,
      detail: off.outcome,
    }),
  ];
};
