// @layer unit. S29 R1: the scanner job's schedule, its presence policy and its enabled rule.
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { scannerJobSpec } from './job.ts';
import { ScannerSettingsSchema } from './settings.ts';

const specOf = (on: 'on' | 'off', league: LeagueId | null) =>
  scannerJobSpec({
    enabled: () => on === 'on',
    league: () => league,
    tick: async () => Promise.resolve('unchanged'),
  });

describe('scanner job', () => {
  it('holds R1 values and is disabled with the section off or no PoE1 league', () => {
    const league = LeagueIdSchema.parse('Mercenaries');
    expect(specOf('on', league)).toMatchObject({
      kind: 'in-process',
      name: 'scanner-poe1',
      game: 'poe1',
      intervalMs: 600_000,
      ceilingMs: 600_000,
      jitter: 0.1,
      standDownMs: 600_000,
      degradedAfterMs: 1_800_000,
      presence: { policy: 'pause-while-other-game', unknown: 'run' },
    });
    expect(specOf('on', league).enabled()).toBe(true);
    expect(specOf('off', league).enabled()).toBe(false);
    expect(specOf('on', null).enabled()).toBe(false);
    expect(ScannerSettingsSchema.parse({})).toEqual({ poe1Enabled: false });
  });
});
