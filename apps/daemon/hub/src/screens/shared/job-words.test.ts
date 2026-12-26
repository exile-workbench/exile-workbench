// @layer unit. S15a R8, R21, R22 (amended 20.12.2026): a job's readable name, its outcome and its pause in plain words.
import { describe, expect, it } from 'vitest';
import { fmtClock } from '../../shell/time.ts';
import { jobName, outcomeChip, pausedText } from './job-words.ts';

describe('jobName', () => {
  it('a known id reads as words with its game, an unknown one as its own words', () => {
    expect(jobName('backup', 'poe2')).toBe('Store backup, PoE2');
    expect(jobName('backup-poe1', 'poe1')).toBe('Store backup, PoE1');
    expect(jobName('ninja-poe2', 'poe2')).toBe('poe.ninja prices, PoE2');
    expect(jobName('some-plugin-job', null)).toBe('Some plugin job');
    expect(jobName('some-plugin-job-poe1', 'poe1')).toBe('Some plugin job, PoE1');
    expect(jobName('constructor', null)).toBe('Constructor');
  });
});

describe('outcomeChip and pausedText', () => {
  it('the four outcomes in plain words, none for null, and a pause names its end', () => {
    expect([
      outcomeChip('changed'),
      outcomeChip('unchanged'),
      outcomeChip('yielded'),
      outcomeChip('failed'),
      outcomeChip(null),
    ]).toEqual([
      { text: 'changed', variant: 'pos' },
      { text: 'no change', variant: 'muted' },
      { text: 'postponed', variant: 'warn' },
      { text: 'failed', variant: 'danger' },
      null,
    ]);
    expect(pausedText(1789990060000)).toBe(`paused until ${fmtClock(1789990060000)}`);
  });
});
