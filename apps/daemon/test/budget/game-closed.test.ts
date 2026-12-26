// @layer unit. The budget tests' pure helpers (S7 R16, R17): the game guard's reading of a probe, the start median and the memory
// verdict. Outside *.budget.test.ts on purpose: the main run checks them while the game runs and the budget leg skips.
import { gameProcesses } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { judgeMemory, judgeStarts, MB, median, p100, parseWorkingSet } from './budget-math.ts';
import { runningGames } from './game-closed.ts';

describe('game guard', () => {
  it('a running PathOfExile* process is named, so the measurement skips (R16 game closed)', () => {
    const tasklist = [
      '"System Idle Process","0","Services","0","8 K"',
      '"PathOfExileSteam.exe","4242","Console","1","2,100,000 K"',
      '"node.exe","77","Console","1","50,000 K"',
      '"pathofexile_x64.exe","4343","Console","1","1,000 K"',
      '',
    ].join('\r\n');

    expect(runningGames({ ok: true, names: gameProcesses(tasklist) })).toEqual([
      'PathOfExileSteam.exe',
      'pathofexile_x64.exe',
    ]);
  });

  it('no game process measures: a tool and a lookalike name no game', () => {
    const tasklist =
      '"APT Plus.exe","5","Console","1","1 K"\r\n"PathOfBuilding.exe","6","Console","1","1 K"\r\n"MyPathOfExileTool.exe","7","Console","1","1 K"\r\n';

    expect(runningGames({ ok: true, names: gameProcesses(tasklist) })).toEqual([]);
  });

  it('a failed probe refuses the measurement, never reads as a closed game', () => {
    expect(() => runningGames({ ok: false, why: 'tasklist listed no process' })).toThrow(
      'budget not measured: game probe failed: tasklist listed no process',
    );
  });
});

describe('start budget helpers', () => {
  it('the median of an odd series is its middle value and p100 its worst', () => {
    expect(median([5200, 4100, 4300, 4900, 4000])).toBe(4300);
    expect(p100([5200, 4100, 4300, 4900, 4000])).toBe(5200);
    expect(median([1, 3, 2, 4])).toBe(2.5);
  });

  it('a median at or under the ceiling passes even with one slow start', () => {
    const budget = judgeStarts('fresh', [5200, 4100, 4300, 4900, 4000], 5000);

    expect(budget.ok).toBe(true);
    expect(budget.line).toBe(
      'start budget fresh: median 4300 ms within 5000 ms, p100 5200 ms, samples [5200, 4100, 4300, 4900, 4000]',
    );
    expect(judgeStarts('warm', [5000, 5000, 5000, 1, 1], 5000).ok).toBe(true);
  });

  it('a median over the ceiling fails naming the median', () => {
    const budget = judgeStarts('warm', [5100, 5100, 5100, 4000, 4000], 5000);

    expect(budget.ok).toBe(false);
    expect(budget.median).toBe(5100);
    expect(budget.line).toContain('median 5100 ms over 5000 ms');
  });

  it('an empty series is refused, never judged', () => {
    expect(() => median([])).toThrow('median of no samples');
  });
});

describe('memory budget helpers', () => {
  it('a WorkingSet64 line parses to its bytes and anything else is refused', () => {
    expect(parseWorkingSet('104857600\r\n')).toBe(104_857_600);
    expect(() => parseWorkingSet('')).toThrow('WorkingSet64 is not a byte count');
    expect(() => parseWorkingSet('Get-Process: Cannot find a process\r\n')).toThrow(
      'WorkingSet64 is not a byte count',
    );
    expect(() => parseWorkingSet('-1')).toThrow('WorkingSet64 is not a byte count');
  });

  it('150 MB passes and one byte more fails, the value printed', () => {
    expect(judgeMemory(150 * MB, 150)).toEqual({
      mb: 150,
      ok: true,
      line: 'memory budget: working set 150.0 MB (157286400 bytes) within 150 MB',
    });
    const over = judgeMemory(150 * MB + 1, 150);
    expect(over.ok).toBe(false);
    expect(over.line).toContain('(157286401 bytes) over 150 MB');
  });
});
