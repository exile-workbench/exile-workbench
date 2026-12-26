// @layer unit. S18 R3, AC3: the grading worker's strict arguments.
import { describe, expect, it } from 'vitest';
import { parseArgs } from './args.ts';

const OK = [
  '--data-dir',
  'B:\\data',
  '--game',
  'poe2',
  '--league',
  'Dawn',
  '--rules',
  'B:\\rules',
] as const;

describe('parseArgs', () => {
  it('--game poe3, a repeated flag and a missing --league each refuse with grading.args', () => {
    expect(parseArgs(OK)).toEqual({
      ok: true,
      value: { dataDir: 'B:\\data', game: 'poe2', league: 'Dawn', rules: 'B:\\rules' },
    });
    const poe3 = parseArgs(OK.map((a) => (a === 'poe2' ? 'poe3' : a)));
    expect(poe3.ok).toBe(false);
    expect(parseArgs([...OK, '--league', 'Standard']).ok).toBe(false);
    expect(parseArgs(OK.slice(0, 4).concat(OK.slice(6))).ok).toBe(false);
    expect(parseArgs([...OK, '--extra', 'x']).ok).toBe(false);
    expect(parseArgs(['--data-dir'])).toEqual({ ok: false, error: '--data-dir has no value' });
  });
});
