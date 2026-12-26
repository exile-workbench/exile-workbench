// @layer unit. S7 R16, R18: the one game probe the budget guard and the gate share, and the refusal line between them.
import { describe, expect, it } from 'vitest';
import {
  gameProcesses,
  type Listing,
  probeGame,
  refusedGames,
  refuseWhileGameRuns,
  TASKLIST,
  TASKLIST_ARGS,
  tasklistImages,
} from './game-processes.ts';

const answering = (over: Partial<Listing>) => async (): Promise<Listing> =>
  Promise.resolve({ code: 0, error: undefined, stdout: '', ...over });

describe('game processes', () => {
  it('matches the game by the image name only', () => {
    const csv = [
      '"System Idle Process","0","Services","0","8 K"',
      '"PathOfExileSteam.exe","4242","Console","1","2,100,000 K"',
      '"MyPathOfExileTool.exe","5","Console","1","1 K"',
      '"pathofexile_x64.exe","4343","Console","1","1,000 K"',
      '',
    ].join('\r\n');

    expect(gameProcesses(csv)).toEqual(['PathOfExileSteam.exe', 'pathofexile_x64.exe']);
  });

  it('an empty or non-CSV listing has no images', () => {
    expect(tasklistImages('')).toEqual([]);
    expect(tasklistImages('INFO: No tasks are running.\r\n')).toEqual([]);
  });
});

describe('game probe', () => {
  it.each([
    ['exit 1', { code: 1, stdout: '"System","4","Services","0","1 K"\r\n' }, 'tasklist exited 1'],
    ['a spawn error', { code: null, error: 'spawn failed: ENOENT' }, 'spawn failed: ENOENT'],
    ['empty stdout', { stdout: '' }, 'tasklist listed no process'],
    ['no CSV rows', { stdout: 'INFO: No tasks are running.\r\n' }, 'tasklist listed no process'],
  ] as const)('a probe with %s fails, never reads as a closed game', async (_name, over, why) => {
    expect(await probeGame(answering(over))).toEqual({ ok: false, why });
  });

  it('a probe listing processes names the game images only', async () => {
    const stdout =
      '"System","4","Services","0","1 K"\r\n"PathOfExile_x64.exe","9","Console","1","1 K"\r\n';

    expect(await probeGame(answering({ stdout }))).toEqual({
      ok: true,
      names: ['PathOfExile_x64.exe'],
    });
  });

  it('runs the absolute tasklist in CSV form', async () => {
    const calls: string[][] = [];

    await probeGame(async (cmd, args) => {
      calls.push([cmd, ...args]);
      return answering({})();
    });

    expect(calls).toEqual([[TASKLIST, ...TASKLIST_ARGS]]);
    expect(TASKLIST).toBe('C:\\Windows\\System32\\tasklist.exe');
  });
});

describe('budget refusal line', () => {
  it('names every running image after the marker', () => {
    expect(refuseWhileGameRuns(['PathOfExileSteam.exe', 'PathOfExile_x64.exe'])).toBe(
      '[ew-budget-refused] budget not measured: game running: PathOfExileSteam.exe, PathOfExile_x64.exe',
    );
  });

  it('reads the images back from refusal lines, each once', () => {
    const out = `x\n${refuseWhileGameRuns(['A.exe'])}\r\n  ${refuseWhileGameRuns(['A.exe', 'B.exe'])}\n`;

    expect(refusedGames(out)).toEqual(['A.exe', 'B.exe']);
  });

  it('a quoted refusal that does not start its line is no refusal', () => {
    expect(
      refusedGames(
        `- ${refuseWhileGameRuns(['A.exe'])}\nExpected: "${refuseWhileGameRuns(['A.exe'])}"`,
      ),
    ).toEqual([]);
  });

  it('the old unmarked message is no refusal', () => {
    expect(refusedGames('budget not measured: game running: A.exe\n')).toEqual([]);
  });
});
