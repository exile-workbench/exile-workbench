// @layer unit. S6 R28, AC28: with APT Plus.exe in the process list the overlay registers no hotkey and shows the notice; fake process list and UI.
import type { Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { guardOldOverlay, OLD_OVERLAY_NOTICE } from './old-overlay.ts';

const row = (image: string, pid: number): string =>
  `"${image}","${String(pid)}","Console","1","123,456 K"`;

const run = async (list: Result<string, string>) => {
  const notices: string[] = [];
  const lines: string[] = [];
  let hotkeys = 0;
  const outcome = await guardOldOverlay({
    tasklist: async () => Promise.resolve(list),
    registerHotkeys: () => {
      hotkeys += 1;
    },
    showNotice: (text) => notices.push(text),
    log: (line) => lines.push(line),
  });
  return { outcome, notices, lines, hotkeys };
};

describe('old overlay', () => {
  it('a process named APT Plus.exe makes the overlay register no hotkey and show the notice', async () => {
    const csv = [row('System', 4), row('APT Plus.exe', 7720), row('node.exe', 812)].join('\r\n');

    const result = await run({ ok: true, value: csv });

    expect(result).toMatchObject({ outcome: 'old-overlay', hotkeys: 0 });
    expect(result.notices).toEqual([
      'the old APT Plus overlay is running: close it, then restart Exile Workbench',
    ]);
    expect(OLD_OVERLAY_NOTICE).toBe(result.notices[0]);
  });

  it('without APT Plus.exe, a look-alike name included, the hotkeys are registered and no notice shows', async () => {
    const csv = [
      row('APT Plus Helper.exe', 1),
      row('ExileWorkbench.exe', 2),
      row('node.exe', 3),
    ].join('\n');

    const result = await run({ ok: true, value: csv });

    expect(result).toMatchObject({ outcome: 'hotkeys', hotkeys: 1, notices: [] });
  });

  it('matches the image name case-insensitively, as Windows does', async () => {
    const result = await run({ ok: true, value: row('apt plus.EXE', 9) });

    expect(result).toMatchObject({ outcome: 'old-overlay', hotkeys: 0 });
  });

  it('an unreadable process list is logged and does not block the hotkeys', async () => {
    const result = await run({ ok: false, error: 'tasklist exited 1' });

    expect(result).toMatchObject({ outcome: 'hotkeys', hotkeys: 1, notices: [] });
    expect(result.lines).toEqual([
      'old-overlay: process list unreadable, hotkeys registered: tasklist exited 1',
    ]);
  });
});
