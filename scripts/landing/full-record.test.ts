// @layer module. ADR-0008: the landing check says loudly that the last full run is red, missing, unreadable
// or older than two days, and an attempt that ended in nothing never replaces the last verdict.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropRepo, put, writeRepo } from '../../packages/config/testing/gate-fixture.ts';
import { describeRecord, readRecord, recordPaths, writeJson } from './full-record.mjs';

const ENDED = '2026-12-20T04:00:00.000Z';
const at = (hours: number): number => Date.parse(ENDED) + hours * 3_600_000;
const finished = (over: Readonly<Record<string, unknown>> = {}) => ({
  commit: 'a'.repeat(40),
  startedAt: '2026-12-20T03:30:00.000Z',
  endedAt: ENDED,
  verdict: 'green' as const,
  redFiles: [],
  redLegs: [],
  ...over,
});

describe('the full run record', () => {
  let dir = '';
  beforeEach(() => {
    dir = writeRepo({});
  });
  afterEach(() => {
    dropRepo(dir);
  });
  const lines = (now: number) => describeRecord(readRecord(dir), now);

  it('a green run of today is one quiet line with its age and commit', () => {
    writeJson(recordPaths(dir).finished, finished());

    expect(lines(at(5.5))).toEqual(['landing: the last full run is green, 5 h old, on aaaaaaaaa']);
  });

  it.each([
    {
      what: 'red',
      over: { verdict: 'red', redFiles: ['a.test.ts'], redLegs: ['eslint'] },
      hours: 1,
      said: 'RED: a.test.ts, the eslint leg',
    },
    { what: 'older than two days', over: {}, hours: 49, said: 'OLDER THAN TWO DAYS' },
    { what: 'from the future', over: {}, hours: -1, said: 'ITS TIME IS IN THE FUTURE' },
  ])('a run $what is loud', ({ over, hours, said }) => {
    writeJson(recordPaths(dir).finished, finished(over));

    expect(lines(at(hours))[0]).toMatch(/^landing: !!! the last full run is /u);
    expect(lines(at(hours))[0]).toContain(said);
  });

  it('a green run names each file that needed a second try, a red one says which were red again', () => {
    const secondTry = [
      { file: 'a.test.ts', first: 'timeout: a test: Test timed out in 60000ms.' },
      { file: 'b.test.ts', first: 'error: b test: the page is not there yet' },
      { file: 'torn' },
    ];
    writeJson(recordPaths(dir).finished, finished({ secondTry }));
    const green = lines(at(5.5));
    writeJson(
      recordPaths(dir).finished,
      finished({ secondTry, verdict: 'red', redFiles: ['b.test.ts'], redLegs: ['vitest'] }),
    );

    expect(green).toEqual([
      'landing: the last full run is green, 5 h old, on aaaaaaaaa',
      'landing: !!! SECOND TRY a.test.ts: passed alone, at first timeout: a test: Test timed out in 60000ms.',
      'landing: !!! SECOND TRY b.test.ts: passed alone, at first error: b test: the page is not there yet',
    ]);
    expect(lines(at(5.5))[2]).toBe(
      'landing: !!! SECOND TRY b.test.ts: RED AGAIN, at first error: b test: the page is not there yet',
    );
  });

  it('files the run left to the PC are named with the command that runs them there', () => {
    writeJson(recordPaths(dir).finished, finished({ staysOnPc: ['a.test.ts'] }));

    expect(lines(at(5.5))[1]).toBe(
      'landing: !!! 1 test files of it need a desktop: a.test.ts. Before the install run them on one',
    );
  });

  it('red files of a run that did not finish are loud beside a green verdict', () => {
    writeJson(recordPaths(dir).finished, finished());
    writeJson(recordPaths(dir).red, {
      commit: 'b'.repeat(40),
      at: '2026-12-21T04:00:00.000Z',
      redFiles: ['a.test.ts'],
    });

    expect(readRecord(dir).red).toEqual(['a.test.ts']);
    expect(lines(at(25))).toContain(
      'landing: !!! a full run that did not finish (2026-12-21T04:00:00.000Z UTC, on bbbbbbbbb) found RED: a.test.ts',
    );
  });

  it('no record and a torn one are loud, never green', () => {
    const none = lines(at(0));
    put(dir, 'ew-full-run.json', '{"commit":"abc","verdict":"green"');

    expect(none[0]).toContain('!!! NO FULL RUN: no full run has finished yet');
    expect(lines(at(0))[0]).toContain('!!! NO FULL RUN');
    expect(readRecord(dir).finished).toBeUndefined();
  });

  it('a killed or refused run leaves the verdict before it and says itself on a second line', () => {
    writeJson(recordPaths(dir).finished, finished({ verdict: 'red', redFiles: ['a.test.ts'] }));
    const state = 'started, no end written: still running, or killed';
    writeJson(recordPaths(dir).attempt, { at: '2026-12-21T04:00:00.000Z', commit: 'b', state });

    expect(readRecord(dir).finished?.redFiles).toEqual(['a.test.ts']);
    expect(lines(at(25))[1]).toBe(
      `landing: the full run tried at 2026-12-21T04:00:00.000Z (UTC): ${state}`,
    );
  });
});
